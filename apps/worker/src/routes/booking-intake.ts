import { Hono } from 'hono';
import { getIgAccountById } from '@ig-harness/db';
import { resolveAccount, getAccountClient } from '../lib/accounts.js';
import { requireRole } from '../middleware/role-guard.js';
import { messagingEligibility } from '../services/messaging-window.js';
import { isOutboundPaused } from '../services/human-touch.js';
import { isAutoReplyPaused, nowIso } from '../services/chat-state.js';
import {
  INTAKE_STATES,
  getActiveSession,
  getFlow,
  isBookingIntakeEnabled,
  parseFlowSteps,
  setBookingIntakeEnabled,
  startIntakeSession,
  validateFlowSteps,
  type IntakeFlowRow,
  type IntakeSessionRow,
  type IntakeState,
} from '../services/booking-intake.js';
import type { Env } from '../index.js';

const bookingIntake = new Hono<Env>();

const err = (message: string) => ({ success: false as const, error: message });

function serializeFlow(row: IntakeFlowRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    triggerKeyword: row.trigger_keyword,
    triggerPayload: row.trigger_payload,
    introMessage: row.intro_message,
    confirmMessage: row.confirm_message,
    completeMessage: row.complete_message,
    cancelMessage: row.cancel_message,
    steps: parseFlowSteps(row.steps_json),
    onCompleteTagId: row.on_complete_tag_id,
    onCompleteScenarioId: row.on_complete_scenario_id,
    saveToMetadata: Boolean(row.save_to_metadata),
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type SessionJoin = IntakeSessionRow & {
  flow_name?: string | null;
  steps_json?: string | null;
  follower_name?: string | null;
  follower_username?: string | null;
};

function serializeSession(row: SessionJoin) {
  let answers: Record<string, string> = {};
  try { answers = JSON.parse(row.answers_json || '{}'); } catch { /* keep empty */ }
  const steps = parseFlowSteps(row.steps_json);
  return {
    id: row.id,
    flowId: row.flow_id,
    flowName: row.flow_name ?? null,
    followerId: row.follower_id,
    followerName: row.follower_name ?? null,
    followerUsername: row.follower_username ?? null,
    state: row.state,
    currentStepIndex: row.current_step_index,
    answers,
    // Labelled answers in step order, ready for staff display.
    answerSummary: steps.map((step) => ({ key: step.key, label: step.label, value: answers[step.key] ?? null })),
    staffNote: row.staff_note,
    assignedStaffId: row.assigned_staff_id,
    startedBy: row.started_by,
    startedAt: row.started_at,
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
  };
}

const SESSION_SELECT = `SELECT s.*, f.name AS flow_name, f.steps_json AS steps_json, fo.name AS follower_name, fo.username AS follower_username
  FROM booking_intake_sessions s
  JOIN booking_intake_flows f ON f.id = s.flow_id
  JOIN followers fo ON fo.id = s.follower_id`;

async function readJson(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown> | null> {
  try {
    const body = await c.req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** string | null | undefined with a max length; returns undefined when the value is invalid. */
function optText(value: unknown, max: number): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > max ? undefined : trimmed;
}

// ── Master toggle ───────────────────────────────────────────────────────────

bookingIntake.get('/api/booking-intake/settings', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json(err('account not found'), 404);
    return c.json({ success: true, data: { enabled: await isBookingIntakeEnabled(c.env.DB, account.id) } });
  } catch (e) {
    console.error('GET /api/booking-intake/settings error:', e);
    return c.json(err('Internal server error'), 500);
  }
});

bookingIntake.post('/api/booking-intake/settings', requireRole('owner', 'admin'), async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json(err('account not found'), 404);
    const body = await readJson(c);
    if (!body || typeof body.enabled !== 'boolean') return c.json(err('enabled (boolean) is required'), 400);
    await setBookingIntakeEnabled(c.env.DB, account.id, body.enabled);
    return c.json({ success: true, data: { enabled: body.enabled } });
  } catch (e) {
    console.error('POST /api/booking-intake/settings error:', e);
    return c.json(err('Internal server error'), 500);
  }
});

// ── Flows ───────────────────────────────────────────────────────────────────

bookingIntake.get('/api/booking-intake/flows', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json(err('account not found'), 404);
    const flows = await c.env.DB
      .prepare('SELECT * FROM booking_intake_flows WHERE account_id = ? ORDER BY created_at DESC, rowid DESC')
      .bind(account.id)
      .all<IntakeFlowRow>();
    const counts = await c.env.DB
      .prepare('SELECT flow_id, state, COUNT(*) AS n FROM booking_intake_sessions WHERE account_id = ? GROUP BY flow_id, state')
      .bind(account.id)
      .all<{ flow_id: string; state: string; n: number }>();
    const byFlow = new Map<string, { inProgress: number; submitted: number; confirmed: number }>();
    for (const row of counts.results) {
      const entry = byFlow.get(row.flow_id) ?? { inProgress: 0, submitted: 0, confirmed: 0 };
      if (row.state === 'in_progress' || row.state === 'confirming') entry.inProgress += row.n;
      else if (row.state === 'submitted') entry.submitted += row.n;
      else if (row.state === 'confirmed') entry.confirmed += row.n;
      byFlow.set(row.flow_id, entry);
    }
    return c.json({
      success: true,
      data: flows.results.map((flow) => ({
        ...serializeFlow(flow),
        sessionCounts: byFlow.get(flow.id) ?? { inProgress: 0, submitted: 0, confirmed: 0 },
      })),
    });
  } catch (e) {
    console.error('GET /api/booking-intake/flows error:', e);
    return c.json(err('Internal server error'), 500);
  }
});

type FlowFields = {
  name?: string; description?: string | null; triggerKeyword?: string | null; triggerPayload?: string | null;
  introMessage?: string; confirmMessage?: string; completeMessage?: string; cancelMessage?: string;
  steps?: ReturnType<typeof parseFlowSteps>; onCompleteTagId?: string | null; onCompleteScenarioId?: string | null;
  saveToMetadata?: boolean; isActive?: boolean;
};

/** Validates the writable subset of a flow body. `partial` allows omitted fields (PUT). */
function parseFlowBody(body: Record<string, unknown>, partial: boolean): { ok: true; fields: FlowFields } | { ok: false; error: string } {
  const fields: FlowFields = {};
  if (body.name !== undefined || !partial) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 100) return { ok: false, error: 'name は1〜100文字で指定してください' };
    fields.name = name;
  }
  const nullable: Array<[keyof FlowFields, string, number]> = [
    ['description', 'description', 500], ['triggerPayload', 'triggerPayload', 200],
    ['onCompleteTagId', 'onCompleteTagId', 100], ['onCompleteScenarioId', 'onCompleteScenarioId', 100],
  ];
  for (const [field, name, max] of nullable) {
    if (body[name] === undefined) continue;
    const value = optText(body[name], max);
    if (value === undefined) return { ok: false, error: `${name} は${max}文字以内の文字列またはnullです` };
    (fields as Record<string, unknown>)[field] = value === '' ? null : value;
  }
  if (body.triggerKeyword !== undefined) {
    const value = optText(body.triggerKeyword, 300);
    if (value === undefined) return { ok: false, error: 'triggerKeyword は300文字以内の文字列またはnullです' };
    fields.triggerKeyword = value === '' ? null : value;
  }
  for (const [field, max] of [['introMessage', 1000], ['confirmMessage', 1000], ['completeMessage', 1000], ['cancelMessage', 1000]] as const) {
    if (body[field] === undefined) continue;
    if (typeof body[field] !== 'string' || (body[field] as string).trim().length > max) return { ok: false, error: `${field} は${max}文字以内の文字列です` };
    fields[field] = (body[field] as string).trim();
  }
  if (body.steps !== undefined) {
    const result = validateFlowSteps(body.steps);
    if (!result.ok) return { ok: false, error: result.error };
    fields.steps = result.steps;
  } else if (!partial) {
    fields.steps = [];
  }
  for (const field of ['saveToMetadata', 'isActive'] as const) {
    if (body[field] === undefined) continue;
    if (typeof body[field] !== 'boolean') return { ok: false, error: `${field} は true/false で指定してください` };
    fields[field] = body[field] as boolean;
  }
  return { ok: true, fields };
}

async function validateCompletionRefs(
  db: D1Database,
  accountId: string,
  refs: { onCompleteTagId?: string | null; onCompleteScenarioId?: string | null },
): Promise<string | null> {
  if (refs.onCompleteTagId) {
    const tag = await db
      .prepare('SELECT id FROM tags WHERE id = ? AND account_id = ?')
      .bind(refs.onCompleteTagId, accountId)
      .first<{ id: unknown }>();
    if (!tag) return '指定されたタグはこのアカウントに存在しません';
  }
  if (refs.onCompleteScenarioId) {
    const scenario = await db
      .prepare('SELECT id FROM scenarios WHERE id = ? AND account_id = ?')
      .bind(refs.onCompleteScenarioId, accountId)
      .first<{ id: unknown }>();
    if (!scenario) return '指定されたシナリオはこのアカウントに存在しません';
  }
  return null;
}

bookingIntake.post('/api/booking-intake/flows', requireRole('owner', 'admin'), async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json(err('account not found'), 404);
    const body = await readJson(c);
    if (!body) return c.json(err('JSON body is required'), 400);
    const parsed = parseFlowBody(body, false);
    if (!parsed.ok) return c.json(err(parsed.error), 400);
    const f = parsed.fields;
    const refError = await validateCompletionRefs(c.env.DB, account.id, {
      onCompleteTagId: f.onCompleteTagId,
      onCompleteScenarioId: f.onCompleteScenarioId,
    });
    if (refError) return c.json(err(refError), 400);
    const isActive = f.isActive === true;
    if (isActive && (f.steps?.length ?? 0) === 0) return c.json(err('有効化するには質問ステップが1件以上必要です'), 400);
    const now = nowIso();
    const row = await c.env.DB
      .prepare(
        `INSERT INTO booking_intake_flows
           (id, account_id, name, description, trigger_keyword, trigger_payload, intro_message, confirm_message, complete_message, cancel_message,
            steps_json, on_complete_tag_id, on_complete_scenario_id, save_to_metadata, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .bind(
        crypto.randomUUID(), account.id, f.name, f.description ?? null, f.triggerKeyword ?? null, f.triggerPayload ?? null,
        f.introMessage ?? '', f.confirmMessage ?? '', f.completeMessage ?? '', f.cancelMessage ?? '',
        JSON.stringify(f.steps ?? []), f.onCompleteTagId ?? null, f.onCompleteScenarioId ?? null,
        f.saveToMetadata === false ? 0 : 1, isActive ? 1 : 0, now, now,
      )
      .first<IntakeFlowRow>();
    return c.json({ success: true, data: { ...serializeFlow(row!), sessionCounts: { inProgress: 0, submitted: 0, confirmed: 0 } } }, 201);
  } catch (e) {
    console.error('POST /api/booking-intake/flows error:', e);
    return c.json(err('Internal server error'), 500);
  }
});

async function ownedFlow(c: { env: Env['Bindings'] }, accountId: string, id: string): Promise<IntakeFlowRow | null> {
  const flow = await getFlow(c.env.DB, id);
  return flow && flow.account_id === accountId ? flow : null;
}

bookingIntake.put('/api/booking-intake/flows/:id', requireRole('owner', 'admin'), async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json(err('account not found'), 404);
    const existing = await ownedFlow(c, account.id, c.req.param('id')!);
    if (!existing) return c.json(err('not found'), 404);
    const body = await readJson(c);
    if (!body) return c.json(err('JSON body is required'), 400);
    const parsed = parseFlowBody(body, true);
    if (!parsed.ok) return c.json(err(parsed.error), 400);
    const f = parsed.fields;
    const refError = await validateCompletionRefs(c.env.DB, account.id, {
      onCompleteTagId: f.onCompleteTagId !== undefined ? f.onCompleteTagId : null,
      onCompleteScenarioId: f.onCompleteScenarioId !== undefined ? f.onCompleteScenarioId : null,
    });
    if (refError) return c.json(err(refError), 400);
    const steps = f.steps ?? parseFlowSteps(existing.steps_json);
    const isActive = f.isActive ?? Boolean(existing.is_active);
    if (isActive && steps.length === 0) return c.json(err('有効化するには質問ステップが1件以上必要です'), 400);
    const pick = <T,>(value: T | undefined, current: T) => (value === undefined ? current : value);
    const row = await c.env.DB
      .prepare(
        `UPDATE booking_intake_flows SET name = ?, description = ?, trigger_keyword = ?, trigger_payload = ?, intro_message = ?, confirm_message = ?,
           complete_message = ?, cancel_message = ?, steps_json = ?, on_complete_tag_id = ?, on_complete_scenario_id = ?, save_to_metadata = ?,
           is_active = ?, updated_at = ?
         WHERE id = ? AND account_id = ? RETURNING *`,
      )
      .bind(
        pick(f.name, existing.name), pick(f.description, existing.description), pick(f.triggerKeyword, existing.trigger_keyword),
        pick(f.triggerPayload, existing.trigger_payload), pick(f.introMessage, existing.intro_message), pick(f.confirmMessage, existing.confirm_message),
        pick(f.completeMessage, existing.complete_message), pick(f.cancelMessage, existing.cancel_message), JSON.stringify(steps),
        pick(f.onCompleteTagId, existing.on_complete_tag_id), pick(f.onCompleteScenarioId, existing.on_complete_scenario_id),
        f.saveToMetadata === undefined ? existing.save_to_metadata : f.saveToMetadata ? 1 : 0, isActive ? 1 : 0, nowIso(), existing.id, account.id,
      )
      .first<IntakeFlowRow>();
    return c.json({ success: true, data: serializeFlow(row!) });
  } catch (e) {
    console.error('PUT /api/booking-intake/flows/:id error:', e);
    return c.json(err('Internal server error'), 500);
  }
});

bookingIntake.delete('/api/booking-intake/flows/:id', requireRole('owner', 'admin'), async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json(err('account not found'), 404);
    const existing = await ownedFlow(c, account.id, c.req.param('id')!);
    if (!existing) return c.json(err('not found'), 404);
    // Sessions go with the flow (ON DELETE CASCADE).
    await c.env.DB.prepare('DELETE FROM booking_intake_flows WHERE id = ? AND account_id = ?').bind(existing.id, account.id).run();
    return c.json({ success: true, data: null });
  } catch (e) {
    console.error('DELETE /api/booking-intake/flows/:id error:', e);
    return c.json(err('Internal server error'), 500);
  }
});

// ── Sessions ────────────────────────────────────────────────────────────────

bookingIntake.get('/api/booking-intake/summary', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json(err('account not found'), 404);
    const rows = await c.env.DB
      .prepare('SELECT state, COUNT(*) AS n FROM booking_intake_sessions WHERE account_id = ? GROUP BY state')
      .bind(account.id)
      .all<{ state: string; n: number }>();
    const counts = {
      total: 0,
      inProgress: 0,
      confirming: 0,
      submitted: 0,
      confirmed: 0,
      rescheduling: 0,
      cancelled: 0,
      expired: 0,
    };
    for (const row of rows.results) {
      const n = Number(row.n ?? 0);
      counts.total += n;
      if (row.state === 'in_progress') counts.inProgress = n;
      else if (row.state === 'confirming') counts.confirming = n;
      else if (row.state === 'submitted') counts.submitted = n;
      else if (row.state === 'confirmed') counts.confirmed = n;
      else if (row.state === 'rescheduling') counts.rescheduling = n;
      else if (row.state === 'cancelled') counts.cancelled = n;
      else if (row.state === 'expired') counts.expired = n;
    }
    return c.json({ success: true, data: counts });
  } catch (e) {
    console.error('GET /api/booking-intake/summary error:', e);
    return c.json(err('Internal server error'), 500);
  }
});

bookingIntake.get('/api/booking-intake/sessions', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json(err('account not found'), 404);
    const baseConditions = ['s.account_id = ?'];
    const baseBinds: unknown[] = [account.id];
    const state = c.req.query('state');
    if (state) {
      if (!(INTAKE_STATES as readonly string[]).includes(state)) return c.json(err('invalid state'), 400);
      baseConditions.push('s.state = ?');
      baseBinds.push(state);
    }
    const followerId = c.req.query('followerId');
    if (followerId) { baseConditions.push('s.follower_id = ?'); baseBinds.push(followerId); }
    const flowId = c.req.query('flowId');
    if (flowId) { baseConditions.push('s.flow_id = ?'); baseBinds.push(flowId); }

    const requested = Number(c.req.query('limit') ?? '50');
    const limit = Number.isFinite(requested) ? Math.min(Math.max(Math.trunc(requested), 1), 200) : 50;
    const before = c.req.query('before');
    const baseWhereSql = baseConditions.join(' AND ');

    const pageConditions = [...baseConditions];
    const pageBinds = [...baseBinds];
    let useCursor = false;
    if (before) {
      const sep = before.indexOf('|');
      if (sep <= 0 || sep === before.length - 1) return c.json(err('invalid before cursor'), 400);
      const beforeUpdatedAt = before.slice(0, sep);
      const beforeId = before.slice(sep + 1);
      pageConditions.push('(s.updated_at < ? OR (s.updated_at = ? AND s.id < ?))');
      pageBinds.push(beforeUpdatedAt, beforeUpdatedAt, beforeId);
      useCursor = true;
    }

    const requestedOffset = Number(c.req.query('offset') ?? '0');
    const offset = !useCursor && Number.isFinite(requestedOffset) ? Math.max(Math.trunc(requestedOffset), 0) : 0;
    const pageWhereSql = pageConditions.join(' AND ');

    const [result, totalRow] = await Promise.all([
      useCursor
        ? c.env.DB
            .prepare(`${SESSION_SELECT} WHERE ${pageWhereSql} ORDER BY s.updated_at DESC, s.id DESC LIMIT ?`)
            .bind(...pageBinds, limit + 1)
            .all<SessionJoin>()
        : c.env.DB
            .prepare(`${SESSION_SELECT} WHERE ${pageWhereSql} ORDER BY s.updated_at DESC, s.id DESC LIMIT ? OFFSET ?`)
            .bind(...pageBinds, limit + 1, offset)
            .all<SessionJoin>(),
      c.env.DB
        .prepare(`SELECT COUNT(*) AS n FROM booking_intake_sessions s WHERE ${baseWhereSql}`)
        .bind(...baseBinds)
        .first<{ n: number }>(),
    ]);

    const total = Number(totalRow?.n ?? 0);
    const hasMore = result.results.length > limit;
    const pageRows = hasMore ? result.results.slice(0, limit) : result.results;
    const last = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && last ? `${last.updated_at}|${last.id}` : null;

    return c.json({
      success: true,
      data: pageRows.map(serializeSession),
      meta: { total, limit, offset, hasMore, nextCursor },
    });
  } catch (e) {
    console.error('GET /api/booking-intake/sessions error:', e);
    return c.json(err('Internal server error'), 500);
  }
});

// POST /api/booking-intake/sessions/start — staff-initiated (also used by role "staff").
bookingIntake.post('/api/booking-intake/sessions/start', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json(err('account not found'), 404);
    const body = await readJson(c);
    const flowId = typeof body?.flowId === 'string' ? body.flowId : '';
    const followerId = body?.followerId;
    if (!flowId || (typeof followerId !== 'number' && typeof followerId !== 'string') || !/^\d+$/.test(String(followerId))) {
      return c.json(err('flowId and followerId are required'), 400);
    }
    const db = c.env.DB;
    const flow = await ownedFlow(c, account.id, flowId);
    if (!flow) return c.json(err('not found'), 404);
    const follower = await db
      .prepare('SELECT id, igsid, account_id FROM followers WHERE id = ?')
      .bind(followerId)
      .first<{ id: number; igsid: string; account_id: string | null }>();
    if (!follower || follower.account_id !== account.id) return c.json(err('not found'), 404);

    if (!(await isBookingIntakeEnabled(db, account.id))) {
      return c.json({ success: false, error: '予約受付チャットが無効です。設定でオンにしてから開始してください。', reason: 'intake_disabled' }, 409);
    }
    if (await isOutboundPaused(db)) {
      return c.json({ success: false, error: '送信が一時停止中のため開始できません。', reason: 'outbound_paused' }, 409);
    }
    const eligibility = await messagingEligibility(db, follower.id, account.id);
    if (eligibility !== 'eligible') {
      return c.json({
        success: false,
        error: eligibility === 'standby' ? '他のアプリがこの会話の応答を担当しています。' : '通常DMの24時間枠を過ぎています。相手からの返信を待ってください。',
        reason: eligibility,
      }, 409);
    }
    if (await isAutoReplyPaused(db, follower.id)) {
      return c.json({ success: false, error: 'この会話は自動返信が停止中のため、予約受付を開始できません。', reason: 'auto_reply_paused' }, 409);
    }
    if (parseFlowSteps(flow.steps_json).length === 0) return c.json(err('このフローには質問ステップがありません。'), 409);
    if (await getActiveSession(db, account.id, follower.id)) {
      return c.json({ success: false, error: 'この方には進行中の予約受付があります。', reason: 'session_in_progress' }, 409);
    }

    const igAccount = await getIgAccountById(db, account.id);
    if (!igAccount) return c.json(err('account not found'), 404);
    const client = await getAccountClient(c.env, db, igAccount);
    const session = await startIntakeSession(db, client, { flow, follower: { id: follower.id, igsid: follower.igsid }, accountId: account.id, startedBy: 'staff' });
    const row = await db.prepare(`${SESSION_SELECT} WHERE s.id = ?`).bind(session.id).first<SessionJoin>();
    return c.json({ success: true, data: serializeSession(row!) }, 201);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('POST /api/booking-intake/sessions/start error:', message);
    return c.json(err(message), 500);
  }
});

bookingIntake.patch('/api/booking-intake/sessions/:id', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json(err('account not found'), 404);
    const body = await readJson(c);
    if (!body) return c.json(err('JSON body is required'), 400);
    const id = c.req.param('id');
    const existing = await c.env.DB
      .prepare('SELECT * FROM booking_intake_sessions WHERE id = ? AND account_id = ?')
      .bind(id, account.id)
      .first<IntakeSessionRow>();
    if (!existing) return c.json(err('not found'), 404);

    let state: IntakeState = existing.state;
    if (body.state !== undefined) {
      if (typeof body.state !== 'string' || !(INTAKE_STATES as readonly string[]).includes(body.state)) return c.json(err('invalid state'), 400);
      state = body.state as IntakeState;
    }
    let staffNote = existing.staff_note;
    if (body.staffNote !== undefined) {
      if (typeof body.staffNote !== 'string' || body.staffNote.length > 4000) return c.json(err('staffNote は4000文字以内の文字列です'), 400);
      staffNote = body.staffNote;
    }
    let assigned = existing.assigned_staff_id;
    if (body.assignedStaffId !== undefined) {
      if (body.assignedStaffId !== null && (typeof body.assignedStaffId !== 'string' || body.assignedStaffId.length > 100)) return c.json(err('assignedStaffId は文字列またはnullです'), 400);
      assigned = body.assignedStaffId === '' ? null : (body.assignedStaffId as string | null);
    }
    if (body.state === undefined && body.staffNote === undefined && body.assignedStaffId === undefined) return c.json(err('更新する項目がありません'), 400);

    const now = nowIso();
    await c.env.DB
      .prepare(
        `UPDATE booking_intake_sessions
         SET state = ?, staff_note = ?, assigned_staff_id = ?,
             submitted_at = CASE WHEN ? = 'submitted' AND submitted_at IS NULL THEN ? ELSE submitted_at END,
             updated_at = ?
         WHERE id = ? AND account_id = ?`,
      )
      .bind(state, staffNote, assigned, state, now, now, id, account.id)
      .run();
    const row = await c.env.DB.prepare(`${SESSION_SELECT} WHERE s.id = ?`).bind(id).first<SessionJoin>();
    return c.json({ success: true, data: serializeSession(row!) });
  } catch (e) {
    console.error('PATCH /api/booking-intake/sessions/:id error:', e);
    return c.json(err('Internal server error'), 500);
  }
});

export { bookingIntake };
