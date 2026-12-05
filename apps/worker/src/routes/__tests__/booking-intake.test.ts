import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleMessagingEvent } from '../webhook.js';
import { appFixture, fakeIgClient } from '../../test-utils/app-fixture.js';
import { setOutboundPaused } from '../../services/human-touch.js';
import { processStepDeliveries } from '../../services/step-delivery.js';
import { enqueueCommentRuleJob, processCommentRuleJobs } from '../../services/comment-rule-jobs.js';
import { processFollowupDrip } from '../../services/engagement-gate.js';

const h = vi.hoisted(() => ({ client: null as any }));
vi.mock('../../lib/accounts.js', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getAccountClient: vi.fn(async () => h.client),
}));

const open: Array<{ close(): void }> = [];
let mid = 0;
afterEach(() => { for (const db of open.splice(0)) db.close(); });

type Fixture = Awaited<ReturnType<typeof appFixture>>;
let f: Fixture;
let client: ReturnType<typeof fakeIgClient>;

beforeEach(async () => {
  f = await appFixture();
  open.push(f.sqlite);
  client = fakeIgClient();
  h.client = client;
});

const dm = (text: string, extra: Record<string, unknown> = {}) => ({
  sender: { id: 'user-1' },
  recipient: { id: '111' },
  timestamp: Date.now(),
  message: { mid: `m-${++mid}`, text, ...extra },
});
const inbound = (text: string, extra: Record<string, unknown> = {}) => handleMessagingEvent(f.db, client as any, dm(text, extra), undefined, undefined, 'a');
const choose = (index: number, label = '') => inbound(label, { quick_reply: { payload: `INTAKE_OPT:${index}` } });
const sentTexts = () => [...client.sendText.mock.calls.map((c) => String(c[1])), ...client.sendQuickReply.mock.calls.map((c) => String(c[1]))];
const lastQuestion = () => {
  const all = [
    ...client.sendText.mock.calls.map((c, i) => ({ order: client.sendText.mock.invocationCallOrder[i] ?? 0, text: String(c[1]) })),
    ...client.sendQuickReply.mock.calls.map((c, i) => ({ order: client.sendQuickReply.mock.invocationCallOrder[i] ?? 0, text: String(c[1]) })),
  ].sort((a, b) => a.order - b.order);
  return all[all.length - 1]!.text;
};
const session = () => f.sqlite.prepare('SELECT * FROM booking_intake_sessions ORDER BY rowid DESC LIMIT 1').get() as any;

const STEPS = [
  { key: 'menu', label: 'ご希望のメニュー', prompt: 'ご希望のメニューを選んでください', type: 'choice', required: true, options: ['初診', '再診', 'クリーニング'] },
  { key: 'name', label: 'お名前', prompt: 'お名前を教えてください', type: 'text', required: true },
  { key: 'phone', label: '電話番号', prompt: 'お電話番号を教えてください', type: 'tel', required: true },
  { key: 'email', label: 'メール', prompt: 'メールアドレスを教えてください', type: 'email', required: false },
  { key: 'when', label: 'ご希望日時', prompt: 'ご希望の日時を教えてください', type: 'datetime', required: true, placeholder: '12/10 14:00' },
];

async function createFlow(overrides: Record<string, unknown> = {}) {
  const res = await f.request('/api/booking-intake/flows', {
    method: 'POST',
    json: {
      name: '初診予約',
      triggerKeyword: 'yoyaku, 予約',
      triggerPayload: 'START_BOOKING',
      introMessage: 'ご予約を承ります。いくつか質問させてください。',
      completeMessage: '受付が完了しました。',
      cancelMessage: '受付を中止しました。',
      steps: STEPS,
      ...overrides,
    },
  });
  expect(res.status).toBe(201);
  return (await f.json(res)).data as { id: string; isActive: boolean };
}
const setMaster = async (enabled: boolean) => expect((await f.request('/api/booking-intake/settings', { method: 'POST', json: { enabled } })).status).toBe(200);
const activate = async (id: string) => expect((await f.request(`/api/booking-intake/flows/${id}`, { method: 'PUT', json: { isActive: true } })).status).toBe(200);

describe('booking intake defaults', () => {
  it('master toggle defaults OFF and flows default to draft', async () => {
    expect((await f.json(await f.request('/api/booking-intake/settings'))).data).toEqual({ enabled: false });
    const flow = await createFlow();
    expect(flow.isActive).toBe(false);
    expect(f.sqlite.prepare('SELECT is_active FROM booking_intake_flows').get()).toEqual({ is_active: 0 });
    expect(f.sqlite.prepare("SELECT COUNT(*) n FROM integration_settings WHERE key LIKE 'booking_intake_enabled:%'").get()).toEqual({ n: 0 });
  });

  it('persists the master toggle per account under booking_intake_enabled:<accountId>', async () => {
    await setMaster(true);
    expect(f.sqlite.prepare("SELECT value FROM integration_settings WHERE key='booking_intake_enabled:a'").get()).toEqual({ value: '1' });
    expect((await f.json(await f.request('/api/booking-intake/settings'))).data.enabled).toBe(true);
    expect((await f.json(await f.request('/api/booking-intake/settings?account_id=b'))).data.enabled).toBe(false);
    await setMaster(false);
    expect(f.sqlite.prepare("SELECT value FROM integration_settings WHERE key='booking_intake_enabled:a'").get()).toEqual({ value: '0' });
  });

  it('rejects malformed steps and activating a flow with no steps', async () => {
    const bad = async (steps: unknown) => (await f.request('/api/booking-intake/flows', { method: 'POST', json: { name: 'x', steps } })).status;
    expect(await bad('nope')).toBe(400);
    expect(await bad([{ key: 'a', label: 'A', prompt: 'p', type: 'choice', required: true, options: ['only-one'] }])).toBe(400);
    expect(await bad([{ key: 'a', label: 'A', prompt: 'p', type: 'weird', required: true }])).toBe(400);
    expect(await bad([{ key: 'a', label: 'A', prompt: 'p', type: 'text', required: true }, { key: 'a', label: 'B', prompt: 'p', type: 'text', required: true }])).toBe(400);
    expect(await bad([{ key: '__proto__', label: 'A', prompt: 'p', type: 'text', required: true }])).toBe(400);
    expect((await f.request('/api/booking-intake/flows', { method: 'POST', json: { name: 'x', isActive: true, steps: [] } })).status).toBe(400);
  });

  it('only owner/admin may change the toggle and flows; everyone can read', async () => {
    const staffKey = await f.staffKey('staff');
    const adminKey = await f.staffKey('admin');
    expect((await f.request('/api/booking-intake/settings', { key: staffKey })).status).toBe(200);
    expect((await f.request('/api/booking-intake/flows', { key: staffKey })).status).toBe(200);
    expect((await f.request('/api/booking-intake/settings', { key: staffKey, method: 'POST', json: { enabled: true } })).status).toBe(403);
    expect((await f.request('/api/booking-intake/flows', { key: staffKey, method: 'POST', json: { name: 'x' } })).status).toBe(403);
    expect((await f.request('/api/booking-intake/settings', { key: adminKey, method: 'POST', json: { enabled: true } })).status).toBe(200);
    expect((await f.request('/api/booking-intake/flows', { key: adminKey, method: 'POST', json: { name: 'x' } })).status).toBe(201);
  });
});

describe('master toggle OFF: webhook is a no-op for intake', () => {
  it('ignores an active flow trigger, leaves existing scenario handling untouched, but still tracks the inbox', async () => {
    const flow = await createFlow();
    await activate(flow.id);
    f.sqlite.exec("INSERT INTO scenarios(name,trigger_type,trigger_keyword,account_id,is_active) VALUES('kw','dm_keyword','予約','a',1)");

    await inbound('予約したいです');

    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM booking_intake_sessions').get()).toEqual({ n: 0 });
    expect(sentTexts().join('\n')).not.toContain('ご予約を承ります');
    expect(client.sendQuickReply).not.toHaveBeenCalled();
    // Existing dm_keyword scenario handling is unchanged
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM follower_scenarios').get()).toEqual({ n: 1 });
    // Inbox bookkeeping is independent of the intake toggle
    expect(f.sqlite.prepare('SELECT status FROM follower_chat_state WHERE follower_id=1').get()).toEqual({ status: 'unread' });
  });

  it('does not start from a postback payload and does not consume INTAKE_* replies', async () => {
    const flow = await createFlow();
    await activate(flow.id);
    await handleMessagingEvent(f.db, client as any, { sender: { id: 'user-1' }, recipient: { id: '111' }, timestamp: Date.now(), postback: { mid: 'pb-1', title: '予約', payload: 'START_BOOKING' } } as any, undefined, undefined, 'a');
    await inbound('INTAKE_CONFIRM');
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM booking_intake_sessions').get()).toEqual({ n: 0 });
    expect(client.sendText).not.toHaveBeenCalled();
    expect(client.sendQuickReply).not.toHaveBeenCalled();
  });

  it('ignores draft flows even when the master toggle is ON', async () => {
    await createFlow();
    await setMaster(true);
    await inbound('予約');
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM booking_intake_sessions').get()).toEqual({ n: 0 });
    expect(client.sendText).not.toHaveBeenCalled();
  });
});

describe('master toggle ON: conversation', () => {
  it('walks every step type, validates, supports skip/back, confirms and runs completion actions', async () => {
    f.sqlite.exec("INSERT INTO tags(id,name,account_id) VALUES(7,'booked','a'); INSERT INTO scenarios(id,name,trigger_type,account_id) VALUES(5,'after-booking','manual','a')");
    f.sqlite.exec("INSERT INTO scenario_steps(scenario_id,step_order,delay_minutes,message_type,body) VALUES(5,0,60,'text','{\"text\":\"later\"}')");
    const flow = await createFlow({ onCompleteTagId: '7', onCompleteScenarioId: '5' });
    await activate(flow.id);
    await setMaster(true);

    // trigger → intro + first question (quick replies with INTAKE_OPT payloads)
    await inbound('予約したいです');
    expect(client.sendText.mock.calls[0]![1]).toBe('ご予約を承ります。いくつか質問させてください。');
    const [, question, replies] = client.sendQuickReply.mock.calls[0]! as [string, string, Array<{ title: string; payload: string }>];
    expect(question).toContain('(1/5)');
    expect(replies.map((r) => r.payload)).toEqual(['INTAKE_OPT:0', 'INTAKE_OPT:1', 'INTAKE_OPT:2']);
    expect(session()).toMatchObject({ state: 'in_progress', current_step_index: 0, started_by: 'customer' });

    // invalid choice is re-asked, valid payload advances
    await inbound('よくわからない');
    expect(session().current_step_index).toBe(0);
    expect(lastQuestion()).toContain('選択肢からお選びください');
    await choose(1, '再診');
    expect(JSON.parse(session().answers_json)).toEqual({ menu: '再診' });
    expect(lastQuestion()).toContain('(2/5)');

    // text
    await inbound('佐藤 花子');
    // required step cannot be skipped
    await inbound('スキップ');
    expect(session().current_step_index).toBe(2);
    expect(lastQuestion()).toContain('必須');
    // light tel validation
    await inbound('abc');
    expect(session().current_step_index).toBe(2);
    expect(lastQuestion()).toContain('電話番号');
    await inbound('０９０-1234-5678');
    expect(JSON.parse(session().answers_json).phone).toBe('09012345678');

    // optional email: invalid is re-asked, back works, skip works
    await inbound('not-an-email');
    expect(session().current_step_index).toBe(3);
    await inbound('戻る');
    expect(session().current_step_index).toBe(2);
    await inbound('090-1234-5678');
    expect(session().current_step_index).toBe(3);
    await inbound('スキップ');
    expect(session().current_step_index).toBe(4);
    expect(JSON.parse(session().answers_json)).not.toHaveProperty('email');

    // last step → confirmation with summary and buttons
    await inbound('12/10 14:00');
    expect(session().state).toBe('confirming');
    const confirmCall = client.sendQuickReply.mock.calls[client.sendQuickReply.mock.calls.length - 1]! as unknown as [string, string, Array<{ payload: string }>];
    expect(confirmCall[1]).toContain('■ご希望のメニュー: 再診');
    expect(confirmCall[1]).toContain('■お名前: 佐藤 花子');
    expect(confirmCall[1]).toContain('■メール: (未入力)');
    expect(confirmCall[2].map((r) => r.payload)).toEqual(['INTAKE_CONFIRM', 'INTAKE_RESTART', 'INTAKE_CANCEL']);

    // unrelated text while confirming re-prompts instead of confirming
    await inbound('どうしようかな');
    expect(session().state).toBe('confirming');

    await inbound('INTAKE_CONFIRM');
    expect(session()).toMatchObject({ state: 'submitted' });
    expect(session().submitted_at).toBeTruthy();
    expect(lastQuestion()).toBe('受付が完了しました。');

    // metadata merged, tag added, scenario enrolled
    const metadata = JSON.parse((f.sqlite.prepare('SELECT metadata FROM followers WHERE id=1').get() as any).metadata);
    expect(metadata).toMatchObject({ menu: '再診', name: '佐藤 花子', phone: '09012345678', when: '12/10 14:00' });
    expect(f.sqlite.prepare('SELECT tag_id FROM follower_tags WHERE follower_id=1').all()).toEqual([{ tag_id: 7 }]);
    expect(f.sqlite.prepare('SELECT scenario_id,status FROM follower_scenarios WHERE follower_id=1').all()).toEqual([{ scenario_id: 5, status: 'active' }]);

    // every outbound intake message is logged as 'scenario' with kind=booking_intake
    const logs = f.sqlite.prepare("SELECT trigger_source, body FROM messages_log WHERE direction='out'").all() as Array<{ trigger_source: string; body: string }>;
    expect(logs.length).toBeGreaterThan(8);
    for (const log of logs) {
      expect(log.trigger_source).toBe('scenario');
      expect(JSON.parse(log.body)).toMatchObject({ kind: 'booking_intake', flowId: flow.id });
    }
    // after submission the next DM is ordinary again (no active session)
    await inbound('こんにちは');
    expect(session().state).toBe('submitted');
  });

  it('does not save metadata when the flow opts out and tolerates a tag deleted after flow creation', async () => {
    f.sqlite.exec("INSERT INTO tags(id,name,account_id) VALUES(11,'temp-tag','a')");
    const flow = await createFlow({ saveToMetadata: false, onCompleteTagId: '11', steps: [STEPS[1]] });
    await activate(flow.id);
    await setMaster(true);
    // Simulate tag deletion after flow creation
    f.sqlite.exec('DELETE FROM tags WHERE id=11');
    await inbound('yoyaku');
    await inbound('山田');
    expect(session().state).toBe('confirming');
    await inbound('確定');
    expect(session().state).toBe('submitted');
    expect((f.sqlite.prepare('SELECT metadata FROM followers WHERE id=1').get() as any).metadata).toBe('{}');
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM follower_tags WHERE follower_id=1').get()).toEqual({ n: 0 });
    expect(lastQuestion()).toBe('受付が完了しました。');
  });

  it('rejects cross-account or missing tag/scenario references on create/update and guards finalize', async () => {
    f.sqlite.exec("INSERT INTO tags(id,name,account_id) VALUES(21,'tag-b','b'); INSERT INTO scenarios(id,name,trigger_type,account_id) VALUES(22,'scen-b','manual','b')");
    f.sqlite.exec("INSERT INTO scenario_steps(scenario_id,step_order,delay_minutes,message_type,body) VALUES(22,0,0,'text','{\"text\":\"secret-from-b\"}')");

    // POST rejects cross-account and unknown refs
    expect((await f.request('/api/booking-intake/flows', { method: 'POST', json: { name: 'x', steps: [STEPS[1]], onCompleteTagId: '21' } })).status).toBe(400);
    expect((await f.request('/api/booking-intake/flows', { method: 'POST', json: { name: 'x', steps: [STEPS[1]], onCompleteScenarioId: '22' } })).status).toBe(400);
    expect((await f.request('/api/booking-intake/flows', { method: 'POST', json: { name: 'x', steps: [STEPS[1]], onCompleteTagId: '9999' } })).status).toBe(400);

    // PUT rejects cross-account refs
    const flow = await createFlow({ steps: [STEPS[1]] });
    expect((await f.request(`/api/booking-intake/flows/${flow.id}`, { method: 'PUT', json: { onCompleteTagId: '21' } })).status).toBe(400);
    expect((await f.request(`/api/booking-intake/flows/${flow.id}`, { method: 'PUT', json: { onCompleteScenarioId: '22' } })).status).toBe(400);

    // Defense in depth: even if a DB row references another account's tag/scenario, finalize ignores them
    await activate(flow.id);
    await setMaster(true);
    f.sqlite.prepare('UPDATE booking_intake_flows SET on_complete_tag_id=?, on_complete_scenario_id=? WHERE id=?').run('21', '22', flow.id);
    await inbound('yoyaku');
    await inbound('鈴木');
    await inbound('確定');
    expect(session().state).toBe('submitted');
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM follower_tags WHERE follower_id=1').get()).toEqual({ n: 0 });
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM follower_scenarios WHERE follower_id=1').get()).toEqual({ n: 0 });
    expect(sentTexts().join('\n')).not.toContain('secret-from-b');
  });

  it('cancel works at any point and then the follower can start again', async () => {
    const flow = await createFlow();
    await activate(flow.id);
    await setMaster(true);
    await inbound('予約');
    await choose(0, '初診');
    await inbound('キャンセル');
    expect(session().state).toBe('cancelled');
    expect(lastQuestion()).toBe('受付を中止しました。');
    // a cancelled session no longer consumes replies; the trigger starts a fresh one
    await inbound('予約');
    expect(f.sqlite.prepare('SELECT state FROM booking_intake_sessions ORDER BY rowid').all()).toEqual([{ state: 'cancelled' }, { state: 'in_progress' }]);
    await inbound('INTAKE_CANCEL');
    expect(session().state).toBe('cancelled');
  });

  it('INTAKE_BACK, INTAKE_SKIP and INTAKE_RESTART payloads and the first-step back limit', async () => {
    const flow = await createFlow();
    await activate(flow.id);
    await setMaster(true);
    await inbound('予約');
    await inbound('INTAKE_BACK');
    expect(session().current_step_index).toBe(0);
    expect(lastQuestion()).toContain('これ以上戻れません');
    await choose(2);
    await inbound('山田');
    await inbound('0312345678');
    await inbound('INTAKE_SKIP');
    await inbound('来週月曜 10時');
    expect(session().state).toBe('confirming');
    await inbound('INTAKE_BACK');
    expect(session()).toMatchObject({ state: 'in_progress', current_step_index: 4 });
    await inbound('来週火曜 10時');
    expect(session().state).toBe('confirming');
    await inbound('INTAKE_RESTART');
    expect(session()).toMatchObject({ state: 'in_progress', current_step_index: 0, answers_json: '{}' });
  });

  it('matches comma-separated keywords and quick-reply/postback trigger_payload; skips inactive flows', async () => {
    const flow = await createFlow({ triggerKeyword: 'ほげ, 来院予約 ,', triggerPayload: 'START_BOOKING' });
    await activate(flow.id);
    await setMaster(true);
    await inbound('関係ない話');
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM booking_intake_sessions').get()).toEqual({ n: 0 });
    await inbound('来院予約をお願いします');
    expect(session().state).toBe('in_progress');
    await inbound('INTAKE_CANCEL');

    // postback payload
    await handleMessagingEvent(f.db, client as any, { sender: { id: 'user-1' }, recipient: { id: '111' }, timestamp: Date.now(), postback: { mid: 'pb-2', title: '予約', payload: 'START_BOOKING' } } as any, undefined, undefined, 'a');
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM booking_intake_sessions').get()).toEqual({ n: 2 });
    expect(session().state).toBe('in_progress');
    // postback controls continue the session
    await handleMessagingEvent(f.db, client as any, { sender: { id: 'user-1' }, recipient: { id: '111' }, timestamp: Date.now(), postback: { mid: 'pb-3', title: '中止', payload: 'INTAKE_CANCEL' } } as any, undefined, undefined, 'a');
    expect(session().state).toBe('cancelled');

    // quick-reply payload trigger
    await activate(flow.id);
    await inbound('予約する', { quick_reply: { payload: 'START_BOOKING' } });
    expect(session().state).toBe('in_progress');
    await inbound('INTAKE_CANCEL');

    // deactivated flows stop triggering
    await f.request(`/api/booking-intake/flows/${flow.id}`, { method: 'PUT', json: { isActive: false } });
    await inbound('来院予約');
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM booking_intake_sessions').get()).toEqual({ n: 3 });
  });

  it('expires an idle session instead of swallowing a much later unrelated DM', async () => {
    const flow = await createFlow();
    await activate(flow.id);
    await setMaster(true);
    await inbound('予約');
    f.sqlite.exec("UPDATE booking_intake_sessions SET updated_at='2020-01-01T00:00:00Z'");
    client.sendText.mockClear();
    await inbound('こんにちは');
    expect(session().state).toBe('expired');
    expect(client.sendText).not.toHaveBeenCalled();
  });

  it('is skipped while the operator pause or the conversation auto-reply pause is on', async () => {
    const flow = await createFlow();
    await activate(flow.id);
    await setMaster(true);
    await setOutboundPaused(f.db, true);
    await inbound('予約');
    await setOutboundPaused(f.db, false);
    f.sqlite.exec("INSERT INTO follower_chat_state(follower_id,account_id,auto_reply_paused) VALUES(1,'a',1) ON CONFLICT(follower_id) DO UPDATE SET auto_reply_paused=1");
    await inbound('予約');
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM booking_intake_sessions').get()).toEqual({ n: 0 });
    expect(client.sendText).not.toHaveBeenCalled();
    expect(client.sendQuickReply).not.toHaveBeenCalled();
  });

  it('a double-delivered answer advances the session only once (compare-and-swap)', async () => {
    const flow = await createFlow();
    await activate(flow.id);
    await setMaster(true);
    await inbound('予約');
    await Promise.all([choose(0), choose(0)]);
    expect(session().current_step_index).toBe(1);
  });
});

describe('manual start / staff handling', () => {
  it('refuses with a Japanese 409 when disabled, paused, ineligible or already running; then starts', async () => {
    const flow = await createFlow();
    const staffKey = await f.staffKey('staff');
    const start = (key = staffKey, body: unknown = { flowId: flow.id, followerId: 1 }) => f.request('/api/booking-intake/sessions/start', { key, method: 'POST', json: body });

    let res = await start();
    expect(res.status).toBe(409);
    expect((await f.json(res)).error).toContain('無効');
    await setMaster(true);

    await setOutboundPaused(f.db, true);
    res = await start();
    expect(res.status).toBe(409);
    expect((await f.json(res)).error).toContain('停止');
    await setOutboundPaused(f.db, false);

    f.sqlite.exec("UPDATE followers SET last_inbound_at='2020-01-01T00:00:00Z'");
    res = await start();
    expect(res.status).toBe(409);
    expect((await f.json(res)).error).toContain('24時間');
    f.sqlite.exec(`UPDATE followers SET last_inbound_at='${new Date().toISOString()}'`);

    f.sqlite.exec("UPDATE followers SET messaging_owner='standby'");
    expect((await start()).status).toBe(409);
    f.sqlite.exec("UPDATE followers SET messaging_owner='primary'");

    expect((await start(staffKey, { flowId: 'missing', followerId: 1 })).status).toBe(404);
    expect((await start(staffKey, { flowId: flow.id, followerId: 999 })).status).toBe(404);
    expect((await start(staffKey, { flowId: flow.id })).status).toBe(400);
    expect(client.sendText).not.toHaveBeenCalled();

    // draft flows can be started by staff on purpose; intro + first question are sent
    res = await start();
    expect(res.status).toBe(201);
    const created = (await f.json(res)).data;
    expect(created).toMatchObject({ flowId: flow.id, followerId: 1, state: 'in_progress', startedBy: 'staff', currentStepIndex: 0 });
    expect(client.sendText.mock.calls[0]![1]).toBe('ご予約を承ります。いくつか質問させてください。');
    expect(client.sendQuickReply).toHaveBeenCalledTimes(1);

    // a second start is refused while one is running
    res = await start();
    expect(res.status).toBe(409);
    expect((await f.json(res)).reason).toBe('session_in_progress');

    // the customer's reply continues the staff-started session
    await choose(0, '初診');
    expect(JSON.parse(session().answers_json)).toEqual({ menu: '初診' });
  });

  it('refuses a manual start on a conversation with auto-reply paused', async () => {
    const flow = await createFlow();
    await setMaster(true);
    f.sqlite.exec("INSERT INTO follower_chat_state(follower_id,account_id,auto_reply_paused) VALUES(1,'a',1) ON CONFLICT(follower_id) DO UPDATE SET auto_reply_paused=1");
    const res = await f.request('/api/booking-intake/sessions/start', { method: 'POST', json: { flowId: flow.id, followerId: 1 } });
    expect(res.status).toBe(409);
    expect((await f.json(res)).reason).toBe('auto_reply_paused');
  });

  it('cancels the session when the first send fails', async () => {
    const flow = await createFlow();
    await setMaster(true);
    client.sendText.mockRejectedValueOnce(new Error('boom'));
    const res = await f.request('/api/booking-intake/sessions/start', { method: 'POST', json: { flowId: flow.id, followerId: 1 } });
    expect(res.status).toBe(500);
    expect(session().state).toBe('cancelled');
  });

  it('lists/filter sessions, counts them per flow and lets staff triage with PATCH', async () => {
    const flow = await createFlow();
    const other = await createFlow({ name: '再診予約' });
    await setMaster(true);
    const staffKey = await f.staffKey('staff', 'nurse');
    const staffId = (f.sqlite.prepare("SELECT id FROM staff_members WHERE name='nurse'").get() as any).id;
    const started = (await f.json(await f.request('/api/booking-intake/sessions/start', { key: staffKey, method: 'POST', json: { flowId: flow.id, followerId: 1 } }))).data;
    f.sqlite.prepare("INSERT INTO booking_intake_sessions(id,flow_id,account_id,follower_id,state,answers_json) VALUES('s2',?,'a',1,'submitted','{\"menu\":\"初診\"}')").run(other.id);
    f.sqlite.prepare("INSERT INTO booking_intake_sessions(id,flow_id,account_id,follower_id,state) VALUES('s3',?,'a',1,'confirmed')").run(other.id);

    const flows = (await f.json(await f.request('/api/booking-intake/flows'))).data as Array<{ id: string; sessionCounts: any }>;
    expect(flows.find((x) => x.id === flow.id)!.sessionCounts).toEqual({ inProgress: 1, submitted: 0, confirmed: 0 });
    expect(flows.find((x) => x.id === other.id)!.sessionCounts).toEqual({ inProgress: 0, submitted: 1, confirmed: 1 });

    const list = async (qs: string) => (await f.json(await f.request(`/api/booking-intake/sessions${qs}`, { key: staffKey }))).data as any[];
    expect(await list('')).toHaveLength(3);
    expect((await list('?state=submitted')).map((s) => s.id)).toEqual(['s2']);
    expect((await list(`?flowId=${flow.id}`)).map((s) => s.id)).toEqual([started.id]);
    expect(await list('?followerId=1&limit=2')).toHaveLength(2);
    expect(await list('?followerId=2')).toHaveLength(0);
    const detail = (await list('?state=submitted'))[0];
    expect(detail).toMatchObject({ flowName: '再診予約', followerName: 'Alice Sato', answers: { menu: '初診' } });
    expect(detail.answerSummary[0]).toEqual({ key: 'menu', label: 'ご希望のメニュー', value: '初診' });
    expect((await f.request('/api/booking-intake/sessions?state=bogus')).status).toBe(400);

    const patched = await f.request('/api/booking-intake/sessions/s2', { key: staffKey, method: 'PATCH', json: { state: 'confirmed', staffNote: '10/12 14:00 で確定', assignedStaffId: staffId } });
    expect(patched.status).toBe(200);
    expect((await f.json(patched)).data).toMatchObject({ state: 'confirmed', staffNote: '10/12 14:00 で確定', assignedStaffId: staffId });
    expect((await f.request('/api/booking-intake/sessions/s2', { key: staffKey, method: 'PATCH', json: { state: 'bogus' } })).status).toBe(400);
    expect((await f.request('/api/booking-intake/sessions/s2', { key: staffKey, method: 'PATCH', json: {} })).status).toBe(400);
    expect((await f.request('/api/booking-intake/sessions/none', { key: staffKey, method: 'PATCH', json: { state: 'confirmed' } })).status).toBe(404);
  });

  it('scopes flows and sessions to the acting account and supports PUT/DELETE', async () => {
    const flow = await createFlow();
    f.sqlite.prepare("INSERT INTO booking_intake_flows(id,account_id,name) VALUES('theirs','b','other account')").run();
    expect((await f.json(await f.request('/api/booking-intake/flows'))).data.map((x: any) => x.id)).toEqual([flow.id]);
    expect((await f.request('/api/booking-intake/flows/theirs', { method: 'PUT', json: { name: 'hijack' } })).status).toBe(404);
    expect((await f.request('/api/booking-intake/flows/theirs', { method: 'DELETE' })).status).toBe(404);

    const updated = await f.request(`/api/booking-intake/flows/${flow.id}`, { method: 'PUT', json: { name: '改名', triggerKeyword: null, steps: [STEPS[1]] } });
    expect((await f.json(updated)).data).toMatchObject({ name: '改名', triggerKeyword: null, steps: [STEPS[1]], triggerPayload: 'START_BOOKING' });
    f.sqlite.prepare("INSERT INTO booking_intake_sessions(id,flow_id,account_id,follower_id) VALUES('s9',?,'a',1)").run(flow.id);
    expect((await f.request(`/api/booking-intake/flows/${flow.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(f.sqlite.prepare('SELECT COUNT(*) n FROM booking_intake_sessions').get()).toEqual({ n: 0 });
  });

  it('paginates sessions with stable cursor (no drift on concurrent inserts) and returns exact counts via /summary', async () => {
    const flow = await createFlow();
    const staffKey = await f.staffKey('staff');
    f.sqlite.prepare("INSERT INTO booking_intake_sessions(id,flow_id,account_id,follower_id,state,updated_at) VALUES('p1',?,'a',1,'submitted','2026-01-01T00:00:01Z')").run(flow.id);
    f.sqlite.prepare("INSERT INTO booking_intake_sessions(id,flow_id,account_id,follower_id,state,updated_at) VALUES('p2',?,'a',1,'submitted','2026-01-01T00:00:02Z')").run(flow.id);
    f.sqlite.prepare("INSERT INTO booking_intake_sessions(id,flow_id,account_id,follower_id,state,updated_at) VALUES('p3',?,'a',1,'confirmed','2026-01-01T00:00:03Z')").run(flow.id);

    const page1 = await f.json(await f.request('/api/booking-intake/sessions?limit=2', { key: staffKey }));
    expect(page1.data.map((s: any) => s.id)).toEqual(['p3', 'p2']);
    expect(page1.meta).toEqual({ total: 3, limit: 2, offset: 0, hasMore: true, nextCursor: '2026-01-01T00:00:02Z|p2' });

    // A new session arrives at the top while the user is browsing page 1
    f.sqlite.prepare("INSERT INTO booking_intake_sessions(id,flow_id,account_id,follower_id,state,updated_at) VALUES('p4',?,'a',1,'submitted','2026-01-01T00:00:04Z')").run(flow.id);

    // Cursor pagination fetches p1 without duplicating p2 or skipping rows
    const page2 = await f.json(await f.request(`/api/booking-intake/sessions?limit=2&before=${encodeURIComponent(page1.meta.nextCursor)}`, { key: staffKey }));
    expect(page2.data.map((s: any) => s.id)).toEqual(['p1']);
    expect(page2.meta).toEqual({ total: 4, limit: 2, offset: 0, hasMore: false, nextCursor: null });

    // Offset pagination also stays backward-compatible
    const offsetPage = await f.json(await f.request('/api/booking-intake/sessions?limit=2&offset=2', { key: staffKey }));
    expect(offsetPage.data.map((s: any) => s.id)).toEqual(['p2', 'p1']);
    expect(offsetPage.meta.hasMore).toBe(false);

    // Invalid cursor returns 400
    expect((await f.request('/api/booking-intake/sessions?before=badcursor', { key: staffKey })).status).toBe(400);

    const summary = await f.json(await f.request('/api/booking-intake/summary', { key: staffKey }));
    expect(summary.data).toMatchObject({ total: 4, submitted: 3, confirmed: 1, inProgress: 0 });
  });
});

describe('review regression guards', () => {
  it('background delivery workers honor per-conversation auto_reply_paused and resume after unpausing', async () => {
    const now = new Date().toISOString();
    const past = '2020-01-01T00:00:00Z';
    f.sqlite.prepare('UPDATE followers SET last_inbound_at=? WHERE id=1').run(now);
    // Pause follower 1
    f.sqlite.exec("INSERT INTO follower_chat_state(follower_id,account_id,auto_reply_paused) VALUES(1,'a',1)");

    // 1) Scenario step delivery
    f.sqlite.exec("INSERT INTO scenarios(id,name,trigger_type,account_id,is_active) VALUES(30,'s','manual','a',1)");
    f.sqlite.exec("INSERT INTO scenario_steps(scenario_id,step_order,delay_minutes,message_type,body) VALUES(30,1,0,'text','{\"text\":\"step-msg\"}')");
    f.sqlite.prepare("INSERT INTO follower_scenarios(follower_id,scenario_id,current_step,status,next_step_at) VALUES(1,30,0,'active',?)").run(past);

    // 2) Comment-rule job (plus a second unpaused follower in account 'a' to verify no batch starvation)
    f.sqlite.prepare("INSERT INTO followers(id,igsid,username,name,account_id,last_inbound_at,messaging_owner) VALUES(3,'user-3','charlie','Charlie','a',?,'primary')").run(now);
    await enqueueCommentRuleJob(f.db, { accountId: 'a', ruleId: 'r1', commentId: 'c1', followerId: 1, messageType: 'text', body: JSON.stringify({ text: 'paused-comment' }), replyText: null, delaySeconds: 0 });
    await enqueueCommentRuleJob(f.db, { accountId: 'a', ruleId: 'r1', commentId: 'c3', followerId: 3, messageType: 'text', body: JSON.stringify({ text: 'unpaused-comment' }), replyText: null, delaySeconds: 0 });

    // 3) Engagement-gate follow-up drip
    f.sqlite.exec("INSERT INTO engagement_gates(id,account_id,name,trigger_type,initial_dm_text,follow_reminder_dm_text,reward_dm_text,status,followup_dm_sequence) VALUES('g1','a','gate','comment_on_post','hi','follow','reward','active','[{\"text\":\"followup-msg\",\"delay_minutes\":1}]')");
    f.sqlite.prepare("INSERT INTO gate_deliveries(id,gate_id,follower_id,igsid,status,followup_step_sent,next_followup_at) VALUES('gd1','g1',1,'user-1','delivered',0,?)").run(past);

    await processStepDeliveries(f.db, client as any, undefined, 'a');
    await processCommentRuleJobs(f.db, client as any, 'a');
    await processFollowupDrip(f.db, client as any, undefined, 50, undefined, 'a');

    // Follower 1 received nothing and all queued items remain pending/active
    expect(client.sendText).not.toHaveBeenCalled();
    expect(client.sendPrivateReply).toHaveBeenCalledTimes(1);
    expect(client.sendPrivateReply).toHaveBeenCalledWith('c3', 'unpaused-comment');
    expect(f.sqlite.prepare("SELECT status, next_step_at FROM follower_scenarios WHERE follower_id=1 AND scenario_id=30").get()).toEqual({ status: 'active', next_step_at: past });
    expect(f.sqlite.prepare("SELECT status FROM comment_rule_jobs WHERE comment_id='c1'").get()).toEqual({ status: 'pending' });
    expect(f.sqlite.prepare("SELECT followup_step_sent, next_followup_at FROM gate_deliveries WHERE id='gd1'").get()).toEqual({ followup_step_sent: 0, next_followup_at: past });

    // Unpause follower 1 -> all 3 resume cleanly
    f.sqlite.exec('UPDATE follower_chat_state SET auto_reply_paused=0 WHERE follower_id=1');
    await processStepDeliveries(f.db, client as any, undefined, 'a');
    await processCommentRuleJobs(f.db, client as any, 'a');
    await processFollowupDrip(f.db, client as any, undefined, 50, undefined, 'a');

    expect(client.sendText).toHaveBeenCalledWith('user-1', 'step-msg');
    expect(client.sendText).toHaveBeenCalledWith('user-1', 'followup-msg');
    expect(client.sendPrivateReply).toHaveBeenCalledWith('c1', 'paused-comment');
    expect(f.sqlite.prepare("SELECT status FROM comment_rule_jobs WHERE comment_id='c1'").get()).toEqual({ status: 'sent' });
  });

  it('persists anonymous web-form submissions and returns them alongside signed submissions', async () => {
    const created = await f.json(await f.request('/api/forms', {
      method: 'POST',
      json: { name: 'アンケート', fields: [{ name: 'memo', label: 'ご要望', type: 'text', required: true }] },
    }));
    const formId = String(created.data.id);

    // Anonymous submit (no token)
    const anonRes = await f.request(`/api/forms/${formId}/submit`, {
      method: 'POST',
      key: '',
      json: { data: { memo: '午後の予約希望' } },
    });
    expect(anonRes.status).toBe(201);
    const anonBody = await f.json(anonRes);
    expect(anonBody.data.id).toBeTruthy();
    expect(anonBody.data.friendId).toBeNull();
    expect(anonBody.data.data).toEqual({ memo: '午後の予約希望' });

    // Verify persisted and returned by GET /api/forms/:id/submissions
    const listRes = await f.json(await f.request(`/api/forms/${formId}/submissions`));
    expect(listRes.data).toHaveLength(1);
    expect(listRes.data[0]).toMatchObject({
      id: anonBody.data.id,
      friendId: null,
      friendName: null,
      data: { memo: '午後の予約希望' },
    });
    expect((f.sqlite.prepare('SELECT submit_count FROM forms WHERE id=?').get(formId) as any).submit_count).toBe(1);
  });
});
