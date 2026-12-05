-- 0028_chat_ops_and_booking_intake.sql — chat operations + conversational booking intake.
-- Strictly additive: new tables/indexes and ALTER TABLE ... ADD COLUMN only.
-- Production behaviour is unchanged until an operator enables the booking-intake
-- master toggle (integration_settings.booking_intake_enabled:<account_id>) and
-- activates a flow (booking_intake_flows.is_active defaults to 0 = draft).

-- Per-follower inbox state (unread / in progress / resolved), staff assignment,
-- internal notes and the per-conversation auto-reply pause switch.
CREATE TABLE IF NOT EXISTS follower_chat_state (
  follower_id INTEGER PRIMARY KEY REFERENCES followers(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unread' CHECK(status IN ('unread','in_progress','resolved')),
  assigned_staff_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  auto_reply_paused INTEGER NOT NULL DEFAULT 0,
  last_read_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', datetime('now')))
);
CREATE INDEX IF NOT EXISTS idx_follower_chat_state_account_status ON follower_chat_state(account_id, status);

-- Booking intake flow definitions (steps_json is an array of step objects).
CREATE TABLE IF NOT EXISTS booking_intake_flows (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  trigger_keyword TEXT,
  trigger_payload TEXT,
  intro_message TEXT NOT NULL DEFAULT '',
  confirm_message TEXT NOT NULL DEFAULT '',
  complete_message TEXT NOT NULL DEFAULT '',
  cancel_message TEXT NOT NULL DEFAULT '',
  steps_json TEXT NOT NULL DEFAULT '[]',
  on_complete_tag_id TEXT,
  on_complete_scenario_id TEXT,
  save_to_metadata INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', datetime('now'))),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', datetime('now')))
);
CREATE INDEX IF NOT EXISTS idx_booking_intake_flows_account_active ON booking_intake_flows(account_id, is_active);

-- One row per customer conversation with a flow.
CREATE TABLE IF NOT EXISTS booking_intake_sessions (
  id TEXT PRIMARY KEY,
  flow_id TEXT NOT NULL REFERENCES booking_intake_flows(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  follower_id INTEGER NOT NULL REFERENCES followers(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'in_progress' CHECK(state IN ('in_progress','confirming','submitted','confirmed','rescheduling','cancelled','expired')),
  current_step_index INTEGER NOT NULL DEFAULT 0,
  answers_json TEXT NOT NULL DEFAULT '{}',
  staff_note TEXT NOT NULL DEFAULT '',
  assigned_staff_id TEXT,
  started_by TEXT NOT NULL DEFAULT 'customer' CHECK(started_by IN ('customer','staff')),
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', datetime('now'))),
  submitted_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', datetime('now')))
);
CREATE INDEX IF NOT EXISTS idx_booking_intake_sessions_account_state ON booking_intake_sessions(account_id, state, updated_at);
CREATE INDEX IF NOT EXISTS idx_booking_intake_sessions_follower_state ON booking_intake_sessions(follower_id, state);

-- Columns the application layer already reads/writes but schema.sql never had.
ALTER TABLE scenarios ADD COLUMN description TEXT;
ALTER TABLE scenarios ADD COLUMN trigger_tag_id TEXT;
ALTER TABLE scenarios ADD COLUMN line_account_id TEXT;

ALTER TABLE scenario_steps ADD COLUMN condition_type TEXT;
ALTER TABLE scenario_steps ADD COLUMN condition_value TEXT;
ALTER TABLE scenario_steps ADD COLUMN next_step_on_false INTEGER;

ALTER TABLE forms ADD COLUMN description TEXT;
ALTER TABLE forms ADD COLUMN on_submit_tag_id TEXT;
ALTER TABLE forms ADD COLUMN on_submit_scenario_id TEXT;
ALTER TABLE forms ADD COLUMN on_submit_message_type TEXT;
ALTER TABLE forms ADD COLUMN on_submit_message_content TEXT;
ALTER TABLE forms ADD COLUMN save_to_metadata INTEGER NOT NULL DEFAULT 1;
ALTER TABLE forms ADD COLUMN submit_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE forms ADD COLUMN updated_at TEXT;

ALTER TABLE form_submissions ADD COLUMN friend_id TEXT;
ALTER TABLE form_submissions ADD COLUMN data TEXT;
ALTER TABLE form_submissions ADD COLUMN created_at TEXT;

-- Anonymous web-form submissions (form_submissions.follower_id has a legacy NOT NULL FK to followers).
CREATE TABLE IF NOT EXISTS anonymous_form_submissions (
  id TEXT PRIMARY KEY,
  form_id INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', datetime('now')))
);
CREATE INDEX IF NOT EXISTS idx_anonymous_form_submissions_form ON anonymous_form_submissions(form_id, created_at);
