// Conversational booking intake: a staff-defined flow (steps_json) that walks a
// customer through questions over Instagram DM, then hands the answers to staff.
//
// Safety model
//  * Off by default. `booking_intake_enabled:<accountId>` in integration_settings
//    is the per-account master switch and every flow starts as a draft
//    (is_active = 0). Nothing in this module runs from the webhook unless the
//    switch is on.
//  * All outbound intake messages are logged to messages_log with
//    trigger_source = 'scenario' (the CHECK constraint cannot be extended
//    additively) and `kind: 'booking_intake'` in the JSON body.
//  * Session transitions are compare-and-swap so two concurrently drained
//    webhook events cannot both advance the same step.

import type { InstagramClient, QuickReplyItem } from '@ig-harness/ig-sdk';
import { addTagToFriend, enrollFriendInScenario, getScenarioSteps, logMessage } from '@ig-harness/db';
import { setSettingValue } from './human-touch.js';
import { nowIso } from './chat-state.js';
import { processSingleDelivery } from './step-delivery.js';

export const BOOKING_INTAKE_ENABLED_PREFIX = 'booking_intake_enabled:';
export const bookingIntakeEnabledKey = (accountId: string) => `${BOOKING_INTAKE_ENABLED_PREFIX}${accountId}`;

export const INTAKE_STATES = ['in_progress', 'confirming', 'submitted', 'confirmed', 'rescheduling', 'cancelled', 'expired'] as const;
export type IntakeState = (typeof INTAKE_STATES)[number];
export const ACTIVE_INTAKE_STATES: readonly IntakeState[] = ['in_progress', 'confirming'];
/** States shown on the inbox as "has an intake" (customer finished or is mid-way, staff may need to act). */
export const OPEN_INTAKE_STATES: readonly IntakeState[] = ['in_progress', 'confirming', 'submitted', 'rescheduling'];

export const STEP_TYPES = ['choice', 'text', 'datetime', 'tel', 'email'] as const;
export type IntakeStepType = (typeof STEP_TYPES)[number];

export interface IntakeStep {
  key: string;
  label: string;
  prompt: string;
  type: IntakeStepType;
  required: boolean;
  options?: string[];
  placeholder?: string;
}

export interface IntakeFlowRow {
  id: string;
  account_id: string;
  name: string;
  description: string | null;
  trigger_keyword: string | null;
  trigger_payload: string | null;
  intro_message: string;
  confirm_message: string;
  complete_message: string;
  cancel_message: string;
  steps_json: string;
  on_complete_tag_id: string | null;
  on_complete_scenario_id: string | null;
  save_to_metadata: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface IntakeSessionRow {
  id: string;
  flow_id: string;
  account_id: string;
  follower_id: number;
  state: IntakeState;
  current_step_index: number;
  answers_json: string;
  staff_note: string;
  assigned_staff_id: string | null;
  started_by: 'customer' | 'staff';
  started_at: string;
  submitted_at: string | null;
  updated_at: string;
}

export interface IntakeFollower { id: number; igsid: string }
export interface IntakeContext {
  accountId: string;
  workerUrl?: string;
}
type IntakeClient = Pick<InstagramClient, 'sendText' | 'sendQuickReply'> & Partial<InstagramClient>;

/** Customer silence beyond this closes an unfinished session (their next DM is then handled normally). */
export const SESSION_IDLE_TTL_MS = 24 * 60 * 60 * 1000;

const DEFAULT_CANCEL = 'ご予約の受付を中止しました。またのご利用をお待ちしております。';
const DEFAULT_COMPLETE = 'ご予約リクエストを受け付けました。担当者が内容を確認のうえ、改めてご連絡いたします。';
const DEFAULT_CONFIRM_HEADER = '以下の内容でご予約を承ります。';

// ── Master toggle ───────────────────────────────────────────────────────────

/** Default OFF. Any read failure also means OFF. */
export async function isBookingIntakeEnabled(db: D1Database, accountId: string): Promise<boolean> {
  try {
    const row = await db
      .prepare('SELECT value FROM integration_settings WHERE key = ?')
      .bind(bookingIntakeEnabledKey(accountId))
      .first<{ value: string }>();
    const value = String(row?.value ?? '').trim().toLowerCase();
    return value === '1' || value === 'true';
  } catch {
    return false;
  }
}

export async function setBookingIntakeEnabled(db: D1Database, accountId: string, enabled: boolean): Promise<void> {
  await setSettingValue(db, bookingIntakeEnabledKey(accountId), enabled ? '1' : '0');
}

// ── Steps ───────────────────────────────────────────────────────────────────

export function parseFlowSteps(json: string | null | undefined): IntakeStep[] {
  try {
    const parsed = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? (parsed as IntakeStep[]) : [];
  } catch {
    return [];
  }
}

const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Validates and normalises a client-supplied steps array. */
export function validateFlowSteps(input: unknown): { ok: true; steps: IntakeStep[] } | { ok: false; error: string } {
  if (!Array.isArray(input)) return { ok: false, error: 'steps は配列で指定してください' };
  if (input.length > 30) return { ok: false, error: 'steps は30件までです' };
  const seen = new Set<string>();
  const steps: IntakeStep[] = [];
  for (const [index, raw] of input.entries()) {
    const label = `steps[${index}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: `${label} はオブジェクトで指定してください` };
    const step = raw as Record<string, unknown>;
    const key = typeof step.key === 'string' ? step.key.trim() : '';
    if (!KEY_PATTERN.test(key) || FORBIDDEN_KEYS.has(key)) return { ok: false, error: `${label}.key は英字で始まる英数字/アンダースコア40文字以内で指定してください` };
    if (seen.has(key)) return { ok: false, error: `${label}.key が重複しています: ${key}` };
    seen.add(key);
    const stepLabel = typeof step.label === 'string' ? step.label.trim() : '';
    const prompt = typeof step.prompt === 'string' ? step.prompt.trim() : '';
    if (!stepLabel || stepLabel.length > 60) return { ok: false, error: `${label}.label は1〜60文字で指定してください` };
    if (!prompt || prompt.length > 500) return { ok: false, error: `${label}.prompt は1〜500文字で指定してください` };
    if (typeof step.type !== 'string' || !(STEP_TYPES as readonly string[]).includes(step.type)) {
      return { ok: false, error: `${label}.type は ${STEP_TYPES.join('/')} のいずれかです` };
    }
    if (typeof step.required !== 'boolean') return { ok: false, error: `${label}.required は true/false で指定してください` };
    const normalized: IntakeStep = { key, label: stepLabel, prompt, type: step.type as IntakeStepType, required: step.required };
    if (normalized.type === 'choice') {
      const options = Array.isArray(step.options) ? step.options.map((o) => (typeof o === 'string' ? o.trim() : '')) : [];
      if (options.length < 2 || options.length > 13 || options.some((o) => !o || o.length > 80)) {
        return { ok: false, error: `${label}.options は空でない選択肢を2〜13件(各80文字以内)で指定してください` };
      }
      if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) return { ok: false, error: `${label}.options が重複しています` };
      normalized.options = options;
    } else if (step.options !== undefined && step.options !== null) {
      return { ok: false, error: `${label}.options は choice のときのみ指定できます` };
    }
    if (step.placeholder !== undefined && step.placeholder !== null) {
      if (typeof step.placeholder !== 'string' || step.placeholder.length > 200) return { ok: false, error: `${label}.placeholder は200文字以内の文字列です` };
      normalized.placeholder = step.placeholder;
    }
    steps.push(normalized);
  }
  return { ok: true, steps };
}

// ── Controls / validation helpers ───────────────────────────────────────────

function normalizeControl(text: string): string {
  return text.normalize('NFKC').trim().replace(/[。.!！、,\s]+$/u, '').toLowerCase();
}
const isCancel = (t: string) => ['intake_cancel', 'キャンセル', '中止'].includes(t);
const isBack = (t: string) => ['intake_back', '戻る'].includes(t);
const isSkip = (t: string) => ['intake_skip', 'スキップ'].includes(t);
const isConfirm = (t: string) => ['intake_confirm', '確定', '確定する', 'はい'].includes(t);
const isRestart = (t: string) => ['intake_restart', 'やり直す', 'やり直し'].includes(t);

type Parsed = { ok: true; value: string } | { ok: false; hint: string };

function parseAnswer(step: IntakeStep, raw: string): Parsed {
  const text = raw.trim();
  // A stale quick-reply button from an earlier question is not an answer.
  if (step.type !== 'choice' && /^INTAKE_[A-Z]+/.test(text)) return { ok: false, hint: 'こちらの質問にお答えください。' };
  switch (step.type) {
    case 'choice': {
      const options = step.options ?? [];
      const payload = /^INTAKE_OPT:(\d+)$/i.exec(text);
      if (payload) {
        const option = options[Number(payload[1])];
        return option ? { ok: true, value: option } : { ok: false, hint: '選択肢からお選びください。' };
      }
      const lower = text.normalize('NFKC').toLowerCase();
      const byLabel = options.find((o) => o.normalize('NFKC').toLowerCase() === lower);
      if (byLabel) return { ok: true, value: byLabel };
      if (/^\d{1,2}$/.test(lower)) {
        const option = options[Number(lower) - 1];
        if (option) return { ok: true, value: option };
      }
      return { ok: false, hint: '選択肢からお選びください。' };
    }
    case 'tel': {
      const digits = text.normalize('NFKC').replace(/[\s\-‐―ー()（）]/gu, '');
      return /^\+?\d{9,15}$/.test(digits)
        ? { ok: true, value: digits }
        : { ok: false, hint: '電話番号は数字(ハイフン可)でご入力ください。例: 090-1234-5678' };
    }
    case 'email': {
      const email = text.normalize('NFKC');
      return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        ? { ok: true, value: email }
        : { ok: false, hint: 'メールアドレスの形式でご入力ください。例: name@example.com' };
    }
    case 'datetime': {
      const value = text.normalize('NFKC');
      return /\d/.test(value) && value.length <= 100
        ? { ok: true, value }
        : { ok: false, hint: '日時は数字を含めてご入力ください。例: 12/10 14:00' };
    }
    default:
      return text.length > 0 && text.length <= 500 ? { ok: true, value: text } : { ok: false, hint: '500文字以内でご入力ください。' };
  }
}

// ── Sessions ────────────────────────────────────────────────────────────────

function parseAnswers(json: string): Record<string, string> {
  try {
    const parsed = JSON.parse(json || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export async function getFlow(db: D1Database, flowId: string): Promise<IntakeFlowRow | null> {
  return db.prepare('SELECT * FROM booking_intake_flows WHERE id = ?').bind(flowId).first<IntakeFlowRow>();
}

/** The customer's in-flight session, closing it first when it went idle past the TTL. */
export async function getActiveSession(db: D1Database, accountId: string, followerId: number): Promise<IntakeSessionRow | null> {
  const session = await db
    .prepare(
      `SELECT * FROM booking_intake_sessions
       WHERE account_id = ? AND follower_id = ? AND state IN ('in_progress','confirming')
       ORDER BY updated_at DESC, rowid DESC LIMIT 1`,
    )
    .bind(accountId, followerId)
    .first<IntakeSessionRow>();
  if (!session) return null;
  const updated = Date.parse(session.updated_at);
  if (Number.isFinite(updated) && Date.now() - updated > SESSION_IDLE_TTL_MS) {
    await db
      .prepare(`UPDATE booking_intake_sessions SET state = 'expired', updated_at = ? WHERE id = ? AND state IN ('in_progress','confirming')`)
      .bind(nowIso(), session.id)
      .run();
    return null;
  }
  return session;
}

async function casUpdate(
  db: D1Database,
  session: IntakeSessionRow,
  next: { state: IntakeState; index: number; answers: Record<string, string>; submitted?: boolean },
): Promise<boolean> {
  const now = nowIso();
  const result = await db
    .prepare(
      `UPDATE booking_intake_sessions
       SET state = ?, current_step_index = ?, answers_json = ?, submitted_at = CASE WHEN ? = 1 THEN ? ELSE submitted_at END, updated_at = ?
       WHERE id = ? AND state = ? AND current_step_index = ? AND answers_json = ?`,
    )
    .bind(next.state, next.index, JSON.stringify(next.answers), next.submitted ? 1 : 0, now, now, session.id, session.state, session.current_step_index, session.answers_json)
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

// ── Outbound ────────────────────────────────────────────────────────────────

async function sendIntake(
  db: D1Database,
  client: IntakeClient,
  follower: IntakeFollower,
  session: { id: string; flow_id: string },
  text: string,
  quickReplies?: QuickReplyItem[],
  meta: Record<string, unknown> = {},
): Promise<void> {
  if (quickReplies?.length) await client.sendQuickReply(follower.igsid, text, quickReplies);
  else await client.sendText(follower.igsid, text);
  await logMessage(db, {
    followerId: follower.id,
    direction: 'out',
    messageType: quickReplies?.length ? 'quick_reply' : 'text',
    // 'scenario' satisfies the messages_log CHECK; the real origin lives in the body.
    triggerSource: 'scenario',
    body: JSON.stringify({ text, kind: 'booking_intake', flowId: session.flow_id, sessionId: session.id, ...meta }),
  });
}

function questionMessage(step: IntakeStep, index: number, total: number): { text: string; quickReplies?: QuickReplyItem[] } {
  const lines = [`(${index + 1}/${total}) ${step.prompt}`];
  if (step.placeholder) lines.push(`例: ${step.placeholder}`);
  if (!step.required) lines.push('※任意です。「スキップ」で飛ばせます。');
  if (index > 0) lines.push('「戻る」で前の質問に戻れます。');
  if (step.type === 'choice' && step.options) {
    const titlesFit = step.options.every((o) => o.length <= 20);
    if (titlesFit) {
      return {
        text: lines.join('\n'),
        quickReplies: step.options.map((option, i) => ({ content_type: 'text' as const, title: option, payload: `INTAKE_OPT:${i}` })),
      };
    }
    lines.push(...step.options.map((o, i) => `${i + 1}. ${o}`), '番号または選択肢の文字でお答えください。');
  }
  return { text: lines.join('\n') };
}

async function askStep(db: D1Database, client: IntakeClient, follower: IntakeFollower, session: IntakeSessionRow, steps: IntakeStep[], index: number, prefix?: string) {
  const step = steps[index]!;
  const q = questionMessage(step, index, steps.length);
  await sendIntake(db, client, follower, session, prefix ? `${prefix}\n\n${q.text}` : q.text, q.quickReplies, { step: step.key, stepIndex: index });
}

function summaryLines(steps: IntakeStep[], answers: Record<string, string>): string[] {
  return steps.map((step) => `■${step.label}: ${answers[step.key] ? answers[step.key]!.slice(0, 120) : '(未入力)'}`);
}

async function askConfirm(db: D1Database, client: IntakeClient, follower: IntakeFollower, session: IntakeSessionRow, flow: IntakeFlowRow, steps: IntakeStep[], answers: Record<string, string>, prefix?: string) {
  const text = [prefix, flow.confirm_message.trim() || DEFAULT_CONFIRM_HEADER, '', ...summaryLines(steps, answers), '', 'この内容でよろしいですか？'].filter((l) => l !== undefined && l !== null).join('\n').replace(/^\n+/, '');
  await sendIntake(db, client, follower, session, text, [
    { content_type: 'text', title: '確定する', payload: 'INTAKE_CONFIRM' },
    { content_type: 'text', title: 'やり直す', payload: 'INTAKE_RESTART' },
    { content_type: 'text', title: 'キャンセル', payload: 'INTAKE_CANCEL' },
  ], { step: 'confirm' });
}

// ── Start / reply ───────────────────────────────────────────────────────────

/** Creates a session and sends the intro plus the first question. */
export async function startIntakeSession(
  db: D1Database,
  client: IntakeClient,
  input: { flow: IntakeFlowRow; follower: IntakeFollower; accountId: string; startedBy: 'customer' | 'staff'; assignedStaffId?: string | null },
): Promise<IntakeSessionRow> {
  const steps = parseFlowSteps(input.flow.steps_json);
  if (steps.length === 0) throw new Error('flow has no steps');
  const now = nowIso();
  const session = (await db
    .prepare(
      `INSERT INTO booking_intake_sessions (id, flow_id, account_id, follower_id, state, current_step_index, answers_json, started_by, assigned_staff_id, started_at, updated_at)
       VALUES (?, ?, ?, ?, 'in_progress', 0, '{}', ?, ?, ?, ?) RETURNING *`,
    )
    .bind(crypto.randomUUID(), input.flow.id, input.accountId, input.follower.id, input.startedBy, input.assignedStaffId ?? null, now, now)
    .first<IntakeSessionRow>())!;
  try {
    if (input.flow.intro_message.trim()) await sendIntake(db, client, input.follower, session, input.flow.intro_message.trim(), undefined, { step: 'intro' });
    await askStep(db, client, input.follower, session, steps, 0);
  } catch (err) {
    await db.prepare(`UPDATE booking_intake_sessions SET state = 'cancelled', updated_at = ? WHERE id = ?`).bind(nowIso(), session.id).run();
    throw err;
  }
  return session;
}

/**
 * Handles a customer message for their in-flight session.
 * Returns true when a session consumed the message.
 */
export async function handleIntakeReply(
  db: D1Database,
  client: IntakeClient,
  follower: IntakeFollower,
  text: string,
  ctx: IntakeContext,
): Promise<boolean> {
  const session = await getActiveSession(db, ctx.accountId, follower.id);
  if (!session) return false;
  const flow = await getFlow(db, session.flow_id);
  if (!flow) return false;
  const steps = parseFlowSteps(flow.steps_json);
  const answers = parseAnswers(session.answers_json);
  const control = normalizeControl(text);

  if (isCancel(control)) {
    if (!(await casUpdate(db, session, { state: 'cancelled', index: session.current_step_index, answers }))) return true;
    await sendIntake(db, client, follower, session, flow.cancel_message.trim() || DEFAULT_CANCEL, undefined, { step: 'cancel' });
    return true;
  }

  // The flow may have been edited to fewer steps while the customer was mid-way.
  if (session.state === 'in_progress' && session.current_step_index >= steps.length) {
    if (await casUpdate(db, session, { state: 'confirming', index: steps.length, answers })) await askConfirm(db, client, follower, session, flow, steps, answers);
    return true;
  }

  if (session.state === 'confirming') {
    if (isConfirm(control)) return finalize(db, client, follower, session, flow, steps, answers, ctx);
    if (isRestart(control)) {
      if (await casUpdate(db, session, { state: 'in_progress', index: 0, answers: {} })) await askStep(db, client, follower, session, steps, 0);
      return true;
    }
    if (isBack(control)) {
      const last = Math.max(steps.length - 1, 0);
      if (await casUpdate(db, session, { state: 'in_progress', index: last, answers })) await askStep(db, client, follower, session, steps, last);
      return true;
    }
    await askConfirm(db, client, follower, session, flow, steps, answers, '下のボタンまたは「確定」「やり直す」「キャンセル」でお答えください。');
    return true;
  }

  const index = session.current_step_index;
  const step = steps[index]!;

  if (isBack(control)) {
    if (index === 0) {
      await askStep(db, client, follower, session, steps, 0, 'これ以上戻れません。');
      return true;
    }
    if (await casUpdate(db, session, { state: 'in_progress', index: index - 1, answers })) await askStep(db, client, follower, session, steps, index - 1);
    return true;
  }

  let value: string | null = null;
  if (isSkip(control)) {
    if (step.required) {
      await askStep(db, client, follower, session, steps, index, 'この質問は必須です。');
      return true;
    }
  } else {
    const parsed = parseAnswer(step, text);
    if (!parsed.ok) {
      await askStep(db, client, follower, session, steps, index, parsed.hint);
      return true;
    }
    value = parsed.value;
  }

  const nextAnswers = { ...answers };
  if (value === null) delete nextAnswers[step.key];
  else nextAnswers[step.key] = value;
  const nextIndex = index + 1;
  if (nextIndex >= steps.length) {
    if (await casUpdate(db, session, { state: 'confirming', index: nextIndex, answers: nextAnswers })) await askConfirm(db, client, follower, session, flow, steps, nextAnswers);
  } else if (await casUpdate(db, session, { state: 'in_progress', index: nextIndex, answers: nextAnswers })) {
    await askStep(db, client, follower, session, steps, nextIndex);
  }
  return true;
}

async function finalize(
  db: D1Database,
  client: IntakeClient,
  follower: IntakeFollower,
  session: IntakeSessionRow,
  flow: IntakeFlowRow,
  steps: IntakeStep[],
  answers: Record<string, string>,
  ctx: IntakeContext,
): Promise<boolean> {
  if (!(await casUpdate(db, session, { state: 'submitted', index: session.current_step_index, answers, submitted: true }))) return true;

  if (flow.save_to_metadata) {
    try {
      const row = await db.prepare('SELECT metadata FROM followers WHERE id = ?').bind(follower.id).first<{ metadata: string | null }>();
      let existing: Record<string, unknown> = {};
      try { existing = JSON.parse(row?.metadata || '{}'); } catch { /* corrupt metadata: rebuild from answers */ }
      const known = new Set(steps.map((s) => s.key));
      const merged = { ...existing };
      for (const [key, value] of Object.entries(answers)) if (known.has(key)) merged[key] = value;
      await db.prepare('UPDATE followers SET metadata = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(merged), nowIso(), follower.id).run();
    } catch (err) {
      console.error('[booking-intake] metadata merge failed:', err);
    }
  }
  if (flow.on_complete_tag_id) {
    try {
      const ownedTag = await db
        .prepare('SELECT id FROM tags WHERE id = ? AND account_id = ?')
        .bind(flow.on_complete_tag_id, flow.account_id)
        .first<{ id: unknown }>();
      if (ownedTag) await addTagToFriend(db, String(follower.id), flow.on_complete_tag_id);
    } catch (err) {
      console.error('[booking-intake] tag failed:', err);
    }
  }
  let enrollment: Awaited<ReturnType<typeof enrollFriendInScenario>> | null = null;
  if (flow.on_complete_scenario_id) {
    try {
      const ownedScenario = await db
        .prepare('SELECT id FROM scenarios WHERE id = ? AND account_id = ?')
        .bind(flow.on_complete_scenario_id, flow.account_id)
        .first<{ id: unknown }>();
      if (ownedScenario) {
        const existing = await db.prepare('SELECT id FROM follower_scenarios WHERE follower_id = ? AND scenario_id = ?').bind(follower.id, flow.on_complete_scenario_id).first();
        if (!existing) enrollment = await enrollFriendInScenario(db, follower.id, flow.on_complete_scenario_id);
      }
    } catch (err) {
      console.error('[booking-intake] scenario enroll failed:', err);
    }
  }

  await sendIntake(db, client, follower, session, flow.complete_message.trim() || DEFAULT_COMPLETE, undefined, { step: 'complete' });

  // Deliver an immediate first scenario step only after the confirmation text.
  if (enrollment && enrollment.status === 'active' && flow.on_complete_scenario_id) {
    try {
      const first = (await getScenarioSteps(db, flow.on_complete_scenario_id))[0];
      if (first && first.delay_minutes === 0) {
        await processSingleDelivery(db, client as InstagramClient, { ...enrollment, id: String(enrollment.id), follower_id: String(enrollment.follower_id), scenario_id: String(enrollment.scenario_id) }, ctx.workerUrl, true);
      }
    } catch (err) { console.error('[booking-intake] first scenario step failed:', err); }
  }
  return true;
}

// ── Trigger matching ────────────────────────────────────────────────────────

/** First active flow (oldest first) whose trigger_payload equals, or comma-separated trigger_keyword appears in, the text. */
export async function matchIntakeTrigger(
  db: D1Database,
  accountId: string,
  text: string,
  opts: { payloadOnly?: boolean } = {},
): Promise<IntakeFlowRow | null> {
  const value = text.trim();
  if (!value) return null;
  const flows = await db
    .prepare('SELECT * FROM booking_intake_flows WHERE account_id = ? AND is_active = 1 ORDER BY created_at ASC, rowid ASC')
    .bind(accountId)
    .all<IntakeFlowRow>();
  const lower = value.normalize('NFKC').toLowerCase();
  for (const flow of flows.results) {
    if (flow.trigger_payload && flow.trigger_payload.trim() === value) return flow;
    if (opts.payloadOnly || !flow.trigger_keyword) continue;
    const keywords = flow.trigger_keyword.split(',').map((k) => k.trim().normalize('NFKC').toLowerCase()).filter(Boolean);
    if (keywords.some((keyword) => lower.includes(keyword))) return flow;
  }
  return null;
}
