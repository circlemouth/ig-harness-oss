import { messagingEligibility } from '../services/messaging-window.js';
import { CHAT_STATUSES, isChatStatus, markChatInProgressAfterReply, nowIso } from '../services/chat-state.js';
import { OPEN_INTAKE_STATES } from '../services/booking-intake.js';
import { requireRole } from '../middleware/role-guard.js';
import { Hono } from 'hono';
import {
  getFriends,
  getFriendById,
  getFriendCount,
  addTagToFriend,
  removeTagFromFriend,
  getFriendTags,
  getScenarios,
  enrollFriendInScenario,
  jstNow,
  getIgAccountById,
  hasCheckFollowPostback,
} from '@ig-harness/db';
import type { RichMessageBlock } from '@ig-harness/ig-sdk';
import type { Friend as DbFriend, Tag as DbTag, IgAccount } from '@ig-harness/db';
import { resolveAccount, getAccountClient } from '../lib/accounts.js';
import type { Env } from '../index.js';

const friends = new Hono<Env>();

const MESSAGING_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Convert a D1 snake_case Friend row to the shared camelCase shape */
function serializeFriend(row: DbFriend, now = Date.now()) {
  const messagingOwner = row.messaging_owner ?? 'primary';
  const lastInbound = row.last_inbound_at ? Date.parse(row.last_inbound_at) : NaN;
  // Mirrors messagingEligibility(): primary owner and an inbound within the last 24h.
  const windowOpen = messagingOwner === 'primary' && Number.isFinite(lastInbound) && lastInbound <= now && lastInbound > now - MESSAGING_WINDOW_MS;
  return {
    id: row.id,
    igsid: row.igsid,
    username: row.username,
    displayName: row.name,
    pictureUrl: row.profile_pic_url,
    isFollowing: Boolean(row.is_following),
    score: row.score ?? 0,
    metadata: JSON.parse(row.metadata || '{}'),
    lastInboundAt: row.last_inbound_at ?? null,
    messagingOwner,
    windowOpen,
    windowRemainingSeconds: windowOpen ? Math.max(0, Math.floor((lastInbound + MESSAGING_WINDOW_MS - now) / 1000)) : 0,
    createdAt: row.first_seen_at,
    updatedAt: row.updated_at,
  };
}

type ChatStateRow = {
  status?: string | null;
  assigned_staff_id?: string | null;
  notes?: string | null;
  auto_reply_paused?: number | null;
  last_read_at?: string | null;
  chat_updated_at?: string | null;
};

/** follower_chat_state → API shape. A conversation with no row has chatStatus null. */
function serializeChatState(row: ChatStateRow | null | undefined) {
  return {
    chatStatus: isChatStatus(row?.status) ? row!.status : null,
    assignedStaffId: row?.assigned_staff_id ?? null,
    notes: row?.notes ?? '',
    autoReplyPaused: Number(row?.auto_reply_paused) === 1,
    lastReadAt: row?.last_read_at ?? null,
  };
}

/** One-line inbox preview of a messages_log body (bodies are JSON or legacy plain text). */
export function previewMessageBody(messageType: string | null | undefined, body: string | null | undefined): string {
  let text = '';
  try {
    const parsed = JSON.parse(body ?? '') as Record<string, unknown> | string | null;
    if (typeof parsed === 'string') text = parsed;
    else if (parsed && typeof parsed === 'object') {
      if (typeof parsed.text === 'string' && parsed.text) text = parsed.text;
      else if (parsed.kind === 'rich') text = '[リッチメッセージ]';
      else if (messageType === 'image' || typeof parsed.url === 'string') text = '[画像]';
      else if (Array.isArray(parsed.elements)) text = String((parsed.elements[0] as { title?: string } | undefined)?.title ?? '[テンプレート]');
    }
  } catch {
    text = body ?? '';
  }
  text = text.replace(/\s+/g, ' ').trim();
  if (!text && messageType === 'template') text = '[テンプレート]';
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

/** Convert a D1 snake_case Tag row to the shared camelCase shape */
function serializeTag(row: DbTag) {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    createdAt: row.created_at,
  };
}

// GET /api/friends - list with pagination
friends.get('/api/friends', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);
    const limit = Number(c.req.query('limit') ?? '50');
    const offset = Number(c.req.query('offset') ?? '0');
    const tagId = c.req.query('tagId');
    const lineAccountId = c.req.query('lineAccountId');
    const search = c.req.query('search');
    const chatStatus = c.req.query('chatStatus');
    const windowFilter = c.req.query('window');
    const hasIntake = c.req.query('hasIntake');
    const assignedStaffId = c.req.query('assignedStaffId');
    if (chatStatus && !isChatStatus(chatStatus)) {
      return c.json({ success: false, error: `chatStatus must be one of ${CHAT_STATUSES.join(', ')}` }, 400);
    }

    const db = c.env.DB;

    // Build WHERE conditions — always scoped to the acting IG account
    const conditions: string[] = ['f.account_id = ?'];
    const binds: unknown[] = [account.id];
    if (tagId) {
      conditions.push('EXISTS (SELECT 1 FROM follower_tags ft WHERE ft.follower_id = f.id AND ft.tag_id = ?)');
      binds.push(tagId);
    }
    if (lineAccountId) {
      conditions.push('f.external_user_id = ?');
      binds.push(lineAccountId);
    }
    if (search) {
      conditions.push('(f.name LIKE ? OR f.username LIKE ?)');
      binds.push(`%${search}%`, `%${search}%`);
    }
    if (chatStatus) {
      conditions.push('cs.status = ?');
      binds.push(chatStatus);
    }
    if (windowFilter === 'open') {
      conditions.push(`COALESCE(f.messaging_owner, 'primary') = 'primary' AND f.last_inbound_at IS NOT NULL AND julianday(f.last_inbound_at) <= julianday(?) AND julianday(f.last_inbound_at) > julianday(?)`);
      const nowMs = Date.now();
      binds.push(new Date(nowMs).toISOString(), new Date(nowMs - MESSAGING_WINDOW_MS).toISOString());
    }
    if (hasIntake === '1') {
      conditions.push(`EXISTS (SELECT 1 FROM booking_intake_sessions bs WHERE bs.follower_id = f.id AND bs.state IN (${OPEN_INTAKE_STATES.map(() => '?').join(',')}))`);
      binds.push(...OPEN_INTAKE_STATES);
    }
    if (assignedStaffId) {
      if (assignedStaffId === 'unassigned') conditions.push("(cs.assigned_staff_id IS NULL OR cs.assigned_staff_id = '')");
      else {
        conditions.push('cs.assigned_staff_id = ?');
        binds.push(assignedStaffId);
      }
    }
    // Metadata filters: ?metadata.key=value (e.g. ?metadata.monthly_cost=〜100万円)
    const url = new URL(c.req.url);
    for (const [key, value] of url.searchParams.entries()) {
      if (key.startsWith('metadata.')) {
        const metaKey = key.slice('metadata.'.length);
        conditions.push(`json_extract(f.metadata, '$.' || ?) = ?`);
        binds.push(metaKey, value);
      }
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const chatJoin = 'LEFT JOIN follower_chat_state cs ON cs.follower_id = f.id';

    const countStmt = db.prepare(`SELECT COUNT(*) as count FROM followers f ${chatJoin} ${where}`);
    const totalRow = await (binds.length > 0 ? countStmt.bind(...binds) : countStmt).first<{ count: number }>();
    const total = totalRow?.count ?? 0;

    // sort=recent orders like a chat inbox: threads with the newest
    // message first (followers with no messages sink to the bottom).
    const orderBy =
      c.req.query('sort') === 'recent'
        ? `ORDER BY (SELECT MAX(m.created_at) FROM messages_log m WHERE m.follower_id = f.id) DESC NULLS LAST, f.first_seen_at DESC`
        : 'ORDER BY f.first_seen_at DESC';
    // Latest message and latest open intake are joined by id so each row is
    // enriched in the same query (no N+1).
    const listStmt = db.prepare(
      `SELECT f.*,
         cs.status AS chat_status, cs.assigned_staff_id AS chat_assigned_staff_id, cs.notes AS chat_notes,
         cs.auto_reply_paused AS chat_auto_reply_paused, cs.last_read_at AS chat_last_read_at,
         lm.body AS last_message_body, lm.created_at AS last_message_at, lm.direction AS last_message_direction, lm.message_type AS last_message_type,
         bs.id AS intake_id, bs.flow_id AS intake_flow_id, bf.name AS intake_flow_name, bs.state AS intake_state,
         bs.current_step_index AS intake_step_index, bs.updated_at AS intake_updated_at
       FROM followers f
       ${chatJoin}
       LEFT JOIN messages_log lm ON lm.id = (SELECT MAX(m2.id) FROM messages_log m2 WHERE m2.follower_id = f.id)
       LEFT JOIN booking_intake_sessions bs ON bs.id = (
         SELECT s2.id FROM booking_intake_sessions s2
         WHERE s2.follower_id = f.id AND s2.state IN (${OPEN_INTAKE_STATES.map(() => '?').join(',')})
         ORDER BY s2.updated_at DESC, s2.rowid DESC LIMIT 1)
       LEFT JOIN booking_intake_flows bf ON bf.id = bs.flow_id
       ${where} ${orderBy} LIMIT ? OFFSET ?`,
    );
    const listBinds = [...OPEN_INTAKE_STATES, ...binds, limit, offset];
    const listResult = await listStmt.bind(...listBinds).all<DbFriend & Record<string, any>>();
    const items = listResult.results;
    const now = Date.now();

    // Fetch tags for each friend in parallel so the list response includes tags
    const itemsWithTags = await Promise.all(
      items.map(async (friend) => {
        const tags = await getFriendTags(db, friend.id);
        return {
          ...serializeFriend(friend, now),
          ...serializeChatState({
            status: friend.chat_status,
            assigned_staff_id: friend.chat_assigned_staff_id,
            notes: friend.chat_notes,
            auto_reply_paused: friend.chat_auto_reply_paused,
            last_read_at: friend.chat_last_read_at,
          }),
          lastMessagePreview: friend.last_message_at ? previewMessageBody(friend.last_message_type, friend.last_message_body) : null,
          lastMessageAt: friend.last_message_at ?? null,
          lastMessageDirection: friend.last_message_direction ?? null,
          lastMessageType: friend.last_message_type ?? null,
          activeIntake: friend.intake_id
            ? {
                id: friend.intake_id,
                flowId: friend.intake_flow_id,
                flowName: friend.intake_flow_name ?? null,
                state: friend.intake_state,
                currentStepIndex: friend.intake_step_index,
                updatedAt: friend.intake_updated_at,
              }
            : null,
          tags: tags.map(serializeTag),
        };
      }),
    );

    return c.json({
      success: true,
      data: {
        items: itemsWithTags,
        total,
        page: Math.floor(offset / limit) + 1,
        limit,
        hasNextPage: offset + limit < total,
      },
    });
  } catch (err) {
    console.error('GET /api/friends error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

const FOLLOWER_COUNT_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

/**
 * The account's real Instagram follower count. The followers table only holds
 * users who have interacted with the account (comment / DM / mention), so its
 * row count is a contacts count, not a follower count. The real count comes
 * from the IG user node and is cached for an hour to stay well inside API
 * rate limits. Never throws: on any failure it returns the stale cache or null.
 */
async function getInstagramFollowerCount(
  env: Env['Bindings'],
  db: D1Database,
  account: IgAccount,
): Promise<{ count: number | null; updatedAt: string | null }> {
  const key = `profile:followers_count:${account.id}`;
  let cached: { count: number; fetchedAt: string } | null = null;
  try {
    const row = await db.prepare('SELECT value FROM integration_settings WHERE key = ?')
      .bind(key)
      .first<{ value: string }>();
    if (row?.value) {
      const parsed = JSON.parse(row.value) as { count?: unknown; fetchedAt?: unknown };
      if (typeof parsed.count === 'number' && typeof parsed.fetchedAt === 'string') {
        cached = { count: parsed.count, fetchedAt: parsed.fetchedAt };
        if (Date.now() - Date.parse(parsed.fetchedAt) < FOLLOWER_COUNT_CACHE_TTL_MS) {
          return { count: cached.count, updatedAt: cached.fetchedAt };
        }
      }
    }
  } catch { /* cache read failure: fall through to a live fetch */ }

  try {
    const client = await getAccountClient(env, db, account);
    const fresh = await client.getMyFollowerCount();
    if (fresh !== null) {
      const fetchedAt = new Date().toISOString();
      await db.prepare(
        `INSERT INTO integration_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', datetime('now'))`,
      )
        .bind(key, JSON.stringify({ count: fresh, fetchedAt }))
        .run()
        .catch(() => {});
      return { count: fresh, updatedAt: fetchedAt };
    }
  } catch (err) {
    console.error('GET /api/friends/count follower-count fetch error:', err);
  }
  return cached ? { count: cached.count, updatedAt: cached.fetchedAt } : { count: null, updatedAt: null };
}

// GET /api/friends/count - friend count (must be before /:id)
friends.get('/api/friends/count', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);
    const lineAccountId = c.req.query('lineAccountId');
    let count: number;
    if (lineAccountId) {
      const row = await c.env.DB.prepare('SELECT COUNT(*) as count FROM followers WHERE igsid IS NOT NULL AND external_user_id = ? AND account_id = ?')
        .bind(lineAccountId, account.id).first<{ count: number }>();
      count = row?.count ?? 0;
    } else {
      count = await getFriendCount(c.env.DB, { accountId: account.id });
    }
    // `count` stays the DB contacts count for backward compatibility; the real
    // Instagram follower count travels alongside it under its own name.
    const instagram = await getInstagramFollowerCount(c.env, c.env.DB, account);
    return c.json({
      success: true,
      data: {
        count,
        instagramFollowerCount: instagram.count,
        instagramFollowerCountUpdatedAt: instagram.updatedAt,
      },
    });
  } catch (err) {
    console.error('GET /api/friends/count error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

// GET /api/friends/ref-stats - ref code attribution stats
friends.get('/api/friends/ref-stats', async (c) => {
  try {
    // ref_code is stored in metadata JSON; external_user_id replaces line_account_id
    const externalUserId = c.req.query('lineAccountId');
    const where = externalUserId ? 'WHERE external_user_id = ?' : "WHERE json_extract(metadata, '$.ref_code') IS NOT NULL";
    const binds = externalUserId ? [externalUserId] : [];
    const stmt = c.env.DB.prepare(
      `SELECT json_extract(metadata, '$.ref_code') as ref_code, COUNT(*) as count FROM followers ${where} AND json_extract(metadata, '$.ref_code') IS NOT NULL GROUP BY ref_code ORDER BY count DESC`,
    );
    const result = await (binds.length > 0 ? stmt.bind(...binds) : stmt).all<{ ref_code: string; count: number }>();
    const total = await c.env.DB.prepare(
      `SELECT COUNT(*) as count FROM followers ${externalUserId ? 'WHERE external_user_id = ? AND' : 'WHERE'} json_extract(metadata, '$.ref_code') IS NOT NULL`,
    ).bind(...(externalUserId ? [externalUserId] : [])).first<{ count: number }>();
    return c.json({
      success: true,
      data: {
        routes: result.results.map((r) => ({ refCode: r.ref_code, friendCount: r.count })),
        totalWithRef: total?.count ?? 0,
      },
    });
  } catch (err) {
    console.error('GET /api/friends/ref-stats error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

// GET /api/friends/:id - get single friend with tags
friends.get('/api/friends/:id', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);

    const id = c.req.param('id');
    const db = c.env.DB;

    const [friend, tags] = await Promise.all([
      getFriendById(db, id),
      getFriendTags(db, id),
    ]);

    // 404 (not 403) to avoid leaking cross-account existence
    if (!friend || friend.account_id !== account.id) {
      return c.json({ success: false, error: 'not found' }, 404);
    }

    const [chatState, intakeRows, scenarioRows] = await Promise.all([
      db.prepare('SELECT * FROM follower_chat_state WHERE follower_id = ?').bind(friend.id).first<ChatStateRow>(),
      db
        .prepare(
          `SELECT s.id, s.flow_id, f.name AS flow_name, s.state, s.current_step_index, s.answers_json, s.staff_note,
                  s.assigned_staff_id, s.started_by, s.started_at, s.submitted_at, s.updated_at
           FROM booking_intake_sessions s
           LEFT JOIN booking_intake_flows f ON f.id = s.flow_id
           WHERE s.follower_id = ? AND s.account_id = ?
           ORDER BY s.updated_at DESC, s.rowid DESC LIMIT 10`,
        )
        .bind(friend.id, account.id)
        .all<Record<string, any>>(),
      db
        .prepare(
          `SELECT fs.id, fs.scenario_id, sc.name AS scenario_name, fs.status, fs.current_step, fs.next_step_at, fs.enrolled_at, fs.updated_at
           FROM follower_scenarios fs
           LEFT JOIN scenarios sc ON sc.id = fs.scenario_id
           WHERE fs.follower_id = ?
           ORDER BY fs.enrolled_at DESC, fs.id DESC`,
        )
        .bind(friend.id)
        .all<Record<string, any>>(),
    ]);

    return c.json({
      success: true,
      data: {
        ...serializeFriend(friend),
        ...serializeChatState(chatState),
        tags: tags.map(serializeTag),
        intakeSessions: (intakeRows.results ?? []).map((row) => {
          let answers: Record<string, unknown> = {};
          try { answers = JSON.parse(row.answers_json || '{}'); } catch { /* keep empty */ }
          return {
            id: row.id,
            flowId: row.flow_id,
            flowName: row.flow_name ?? null,
            state: row.state,
            currentStepIndex: row.current_step_index,
            answers,
            staffNote: row.staff_note,
            assignedStaffId: row.assigned_staff_id,
            startedBy: row.started_by,
            startedAt: row.started_at,
            submittedAt: row.submitted_at,
            updatedAt: row.updated_at,
          };
        }),
        scenarios: (scenarioRows.results ?? []).map((row) => ({
          id: row.id,
          scenarioId: row.scenario_id,
          scenarioName: row.scenario_name ?? null,
          status: row.status,
          currentStepOrder: row.current_step,
          nextDeliveryAt: row.next_step_at,
          startedAt: row.enrolled_at,
          updatedAt: row.updated_at,
        })),
      },
    });
  } catch (err) {
    console.error('GET /api/friends/:id error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

// POST /api/friends/:id/tags - add tag
friends.post('/api/friends/:id/tags', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);

    const friendId = c.req.param('id');
    const body = await c.req.json<{ tagId: string }>();

    if (!body.tagId) {
      return c.json({ success: false, error: 'tagId is required' }, 400);
    }

    const db = c.env.DB;

    // Lightweight ownership check — 404 to avoid leaking cross-account existence
    const ownerRow = await db
      .prepare('SELECT account_id FROM followers WHERE id = ?')
      .bind(friendId)
      .first<{ account_id: string | null }>();
    if (!ownerRow || ownerRow.account_id !== account.id) {
      return c.json({ success: false, error: 'not found' }, 404);
    }
    await addTagToFriend(db, friendId, body.tagId);

    // Enroll in tag_added scenarios that match this tag
    const allScenarios = await getScenarios(db);
    for (const scenario of allScenarios) {
      if (scenario.trigger_type === 'tag_added' && scenario.is_active && scenario.trigger_tag_id === body.tagId) {
        const existing = await db
          .prepare(`SELECT id FROM follower_scenarios WHERE follower_id = ? AND scenario_id = ?`)
          .bind(friendId, scenario.id)
          .first();
        if (!existing) {
          await enrollFriendInScenario(db, friendId, scenario.id);
        }
      }
    }

    return c.json({ success: true, data: null }, 201);
  } catch (err) {
    console.error('POST /api/friends/:id/tags error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

// DELETE /api/friends/:id/tags/:tagId - remove tag
friends.delete('/api/friends/:id/tags/:tagId', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);

    const friendId = c.req.param('id');
    const tagId = c.req.param('tagId');

    // Lightweight ownership check — 404 to avoid leaking cross-account existence
    const ownerRow = await c.env.DB
      .prepare('SELECT account_id FROM followers WHERE id = ?')
      .bind(friendId)
      .first<{ account_id: string | null }>();
    if (!ownerRow || ownerRow.account_id !== account.id) {
      return c.json({ success: false, error: 'not found' }, 404);
    }

    await removeTagFromFriend(c.env.DB, friendId, tagId);

    return c.json({ success: true, data: null });
  } catch (err) {
    console.error('DELETE /api/friends/:id/tags/:tagId error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

// PUT /api/friends/:id/metadata - merge metadata fields
friends.put('/api/friends/:id/metadata', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);

    const friendId = c.req.param('id');
    const db = c.env.DB;

    const friend = await getFriendById(db, friendId);
    // 404 (not 403) to avoid leaking cross-account existence
    if (!friend || friend.account_id !== account.id) {
      return c.json({ success: false, error: 'not found' }, 404);
    }

    const body = await c.req.json<Record<string, unknown>>();
    const existing = JSON.parse(friend.metadata || '{}');
    const merged = { ...existing, ...body };
    const now = jstNow();

    await db
      .prepare('UPDATE followers SET metadata = ?, updated_at = ? WHERE id = ?')
      .bind(JSON.stringify(merged), now, friendId)
      .run();

    const updated = await getFriendById(db, friendId);
    const tags = await getFriendTags(db, friendId);

    return c.json({
      success: true,
      data: {
        ...serializeFriend(updated!),
        tags: tags.map(serializeTag),
      },
    });
  } catch (err) {
    console.error('PUT /api/friends/:id/metadata error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

// GET /api/friends/:id/messages - get message history
friends.get('/api/friends/:id/messages', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);

    const friendId = c.req.param('id');
    const db = c.env.DB;

    // Ownership check — 404 to avoid leaking cross-account existence
    const ownerRow = await db
      .prepare('SELECT account_id FROM followers WHERE id = ?')
      .bind(friendId)
      .first<{ account_id: string | null }>();
    if (!ownerRow || ownerRow.account_id !== account.id) {
      return c.json({ success: false, error: 'not found' }, 404);
    }

    const result = await db
      .prepare(
        `SELECT id, direction, message_type as messageType, body as content, created_at as createdAt, trigger_source as triggerSource
         FROM messages_log WHERE follower_id = ? ORDER BY created_at ASC LIMIT 200`,
      )
      .bind(friendId)
      .all<{ id: string; direction: string; messageType: string; content: string; createdAt: string; triggerSource: string | null }>();
    return c.json({ success: true, data: result.results });
  } catch (err) {
    console.error('GET /api/friends/:id/messages error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

// POST /api/friends/:id/messages - send message to friend
// Either `content` (JSON string, as before) or `richMessageId` (a saved rich message of this account).
friends.post('/api/friends/:id/messages', async (c) => {
  try {
    const actingAccount = await resolveAccount(c);
    if (!actingAccount) return c.json({ success: false, error: 'account not found' }, 404);

    const friendId = c.req.param('id');
    const body = await c.req.json<{
      messageType?: string;
      content?: string;
      altText?: string;
      richMessageId?: string;
    }>();

    const richMessageId = typeof body.richMessageId === 'string' && body.richMessageId ? body.richMessageId : null;
    if (!richMessageId && !body.content) {
      return c.json({ success: false, error: 'content is required' }, 400);
    }

    const db = c.env.DB;
    const friend = await getFriendById(db, friendId);
    // 404 (not 403) to avoid leaking cross-account existence
    if (!friend || friend.account_id !== actingAccount.id) {
      return c.json({ success: false, error: 'not found' }, 404);
    }

    // Saved rich message: must belong to the acting account.
    let richBlocks: unknown[] | null = null;
    if (richMessageId) {
      const rich = await db
        .prepare('SELECT blocks FROM rich_messages WHERE id = ? AND account_id = ?')
        .bind(richMessageId, actingAccount.id)
        .first<{ blocks: string }>();
      if (!rich) return c.json({ success: false, error: 'rich message not found' }, 404);
      try {
        const parsedBlocks = JSON.parse(rich.blocks);
        if (!Array.isArray(parsedBlocks) || parsedBlocks.length === 0) throw new Error('empty');
        richBlocks = parsedBlocks;
      } catch {
        return c.json({ success: false, error: 'rich message has no sendable blocks' }, 422);
      }
      if (hasCheckFollowPostback(richBlocks as RichMessageBlock[])) {
        return c.json({ success: false, error: 'フォロー確認ボタンを含むリッチメッセージは手動送信できません。' }, 400);
      }
    }

    const eligibility=await messagingEligibility(db,friend.id,actingAccount.id);
    if (eligibility!=='eligible') return c.json({success:false,error:eligibility==='standby'?'他のアプリがこの会話の応答を担当しています。':'通常DMの24時間枠を過ぎています。相手からの返信を待ってください。',reason:eligibility},409);

    // Message with the friend's owning account — IGSIDs are scoped per
    // business account on Meta's side, so use the owning account's credentials.
    const account = friend.account_id
      ? await getIgAccountById(db, friend.account_id)
      : actingAccount;
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);
    const igClient = await getAccountClient(c.env, c.env.DB, account);
    const igsid = friend.igsid;

    let messageType = body.messageType ?? 'text';
    let loggedBody = body.content ?? '';
    if (richBlocks) {
      await igClient.sendRichMessage(igsid, richBlocks as RichMessageBlock[], { followerUsername: friend.username ?? undefined });
      messageType = 'template';
      loggedBody = JSON.stringify({ kind: 'rich', blocks: richBlocks });
    } else {
      // Send via IG Messaging API
      const content = body.content as string;
      const parsed = JSON.parse(content) as Record<string, unknown>;
      switch (messageType) {
        case 'text':
          await igClient.sendText(igsid, parsed.text as string || content);
          break;
        case 'image':
          await igClient.sendImage(igsid, parsed.url as string);
          break;
        case 'template':
          await igClient.sendGenericTemplate(igsid, parsed.elements as never[]);
          break;
        case 'quick_reply':
          await igClient.sendQuickReply(igsid, parsed.text as string, parsed.quick_replies as never[]);
          break;
        default:
          await igClient.sendText(igsid, typeof parsed.text === 'string' ? parsed.text : content);
      }
    }

    // Log outgoing message
    await db
      .prepare(
        `INSERT INTO messages_log (follower_id, direction, message_type, body, trigger_source)
         VALUES (?, 'out', ?, ?, 'manual')`,
      )
      .bind(friend.id, messageType, loggedBody)
      .run();

    // A staff reply moves an unread conversation to "in progress" (best-effort).
    await markChatInProgressAfterReply(db, friend.id, actingAccount.id);

    return c.json({ success: true, data: { sent: true } });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error('POST /api/friends/:id/messages error:', errMsg);
    return c.json({ success: false, error: errMsg }, 500);
  }
});

// PATCH /api/friends/:id/chat-state - inbox triage (status / assignee / notes / auto-reply pause)
friends.patch('/api/friends/:id/chat-state', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);

    const friendId = c.req.param('id');
    const db = c.env.DB;
    const ownerRow = await db
      .prepare('SELECT id, account_id FROM followers WHERE id = ?')
      .bind(friendId)
      .first<{ id: number; account_id: string | null }>();
    if (!ownerRow || ownerRow.account_id !== account.id) {
      return c.json({ success: false, error: 'not found' }, 404);
    }

    let body: { status?: unknown; assignedStaffId?: unknown; notes?: unknown; autoReplyPaused?: unknown };
    try { body = await c.req.json(); } catch { body = {}; }
    if (!body || typeof body !== 'object') body = {};

    if (body.status !== undefined && !isChatStatus(body.status)) {
      return c.json({ success: false, error: `status must be one of ${CHAT_STATUSES.join(', ')}` }, 400);
    }
    if (body.assignedStaffId !== undefined && body.assignedStaffId !== null && (typeof body.assignedStaffId !== 'string' || body.assignedStaffId.length > 100)) {
      return c.json({ success: false, error: 'assignedStaffId must be a string or null' }, 400);
    }
    if (body.notes !== undefined && (typeof body.notes !== 'string' || body.notes.length > 4000)) {
      return c.json({ success: false, error: 'notes must be a string up to 4000 characters' }, 400);
    }
    if (body.autoReplyPaused !== undefined && typeof body.autoReplyPaused !== 'boolean') {
      return c.json({ success: false, error: 'autoReplyPaused must be a boolean' }, 400);
    }
    if (body.status === undefined && body.assignedStaffId === undefined && body.notes === undefined && body.autoReplyPaused === undefined) {
      return c.json({ success: false, error: 'no fields to update' }, 400);
    }

    let assignedStaffId: string | null | undefined;
    if (body.assignedStaffId !== undefined) {
      assignedStaffId = body.assignedStaffId === '' ? null : (body.assignedStaffId as string | null);
      if (assignedStaffId !== null && assignedStaffId !== 'env-owner') {
        const member = await db.prepare('SELECT id FROM staff_members WHERE id = ?').bind(assignedStaffId).first();
        if (!member) return c.json({ success: false, error: 'assigned staff member not found' }, 400);
      }
    }

    const existing = await db
      .prepare('SELECT * FROM follower_chat_state WHERE follower_id = ?')
      .bind(ownerRow.id)
      .first<ChatStateRow>();
    const now = nowIso();
    const status = (body.status as string | undefined) ?? existing?.status ?? 'unread';
    // Leaving "unread" through triage counts as having read the conversation.
    const lastReadAt = body.status !== undefined && body.status !== 'unread' ? now : (existing?.last_read_at ?? null);
    await db
      .prepare(
        `INSERT INTO follower_chat_state (follower_id, account_id, status, assigned_staff_id, notes, auto_reply_paused, last_read_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(follower_id) DO UPDATE SET
           status = excluded.status, assigned_staff_id = excluded.assigned_staff_id, notes = excluded.notes,
           auto_reply_paused = excluded.auto_reply_paused, last_read_at = excluded.last_read_at, updated_at = excluded.updated_at`,
      )
      .bind(
        ownerRow.id,
        account.id,
        status,
        assignedStaffId !== undefined ? assignedStaffId : (existing?.assigned_staff_id ?? null),
        body.notes !== undefined ? (body.notes as string) : (existing?.notes ?? ''),
        body.autoReplyPaused !== undefined ? (body.autoReplyPaused ? 1 : 0) : (Number(existing?.auto_reply_paused) === 1 ? 1 : 0),
        lastReadAt,
        now,
      )
      .run();

    const row = await db.prepare('SELECT * FROM follower_chat_state WHERE follower_id = ?').bind(ownerRow.id).first<ChatStateRow & { updated_at: string }>();
    return c.json({ success: true, data: { ...serializeChatState(row), updatedAt: row?.updated_at ?? now } });
  } catch (err) {
    console.error('PATCH /api/friends/:id/chat-state error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

// ── Chat snippets (quick-reply templates for staff) ────────────────────────

export interface ChatSnippet { id: string; title: string; category: string; text: string }
const MAX_CHAT_SNIPPETS = 50;

export const DEFAULT_CHAT_SNIPPETS: ChatSnippet[] = [
  { id: 'default-booking-ack', title: '予約リクエスト受付', category: '予約', text: 'ご予約のご希望ありがとうございます。ご希望の日時を第2希望までお知らせください。空き状況を確認してご連絡いたします。' },
  { id: 'default-booking-confirm', title: '予約確定', category: '予約', text: 'ご予約が確定いたしました。当日はお気をつけてお越しください。ご不明な点がございましたら、お気軽にメッセージください。' },
  { id: 'default-booking-reschedule', title: '日程変更のご案内', category: '予約', text: 'ご希望の日時は埋まっておりました。大変申し訳ございませんが、別の日時をいくつかお知らせいただけますでしょうか。' },
  { id: 'default-booking-cancel', title: 'キャンセル受付', category: '予約', text: 'ご予約のキャンセルを承りました。またのご利用をお待ちしております。' },
  { id: 'default-clinic-first-visit', title: '初診のご案内', category: '来院案内', text: '初めてご来院の方は、保険証(お持ちの場合)と診察券をご持参ください。ご予約の10分前までにお越しいただけるとスムーズです。' },
  { id: 'default-clinic-access', title: 'アクセス・駐車場', category: '来院案内', text: '当院の所在地・アクセス方法は、プロフィールのリンクからご確認いただけます。駐車場のご利用についてもお気軽にお尋ねください。' },
  { id: 'default-clinic-late', title: '遅刻のご連絡', category: '来院案内', text: 'ご連絡ありがとうございます。到着予定の時刻をお知らせください。状況に応じて、診察順や時間を調整いたします。' },
  { id: 'default-thanks', title: 'ご来院のお礼', category: 'フォロー', text: '本日はご来院ありがとうございました。その後のお加減はいかがでしょうか。気になる点がございましたら、いつでもご連絡ください。' },
];

function snippetKey(accountId: string) {
  return `chat_snippets:${accountId}`;
}

function normalizeSnippets(value: unknown): ChatSnippet[] | null {
  if (!Array.isArray(value) || value.length > MAX_CHAT_SNIPPETS) return null;
  const seen = new Set<string>();
  const result: ChatSnippet[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return null;
    const item = raw as Record<string, unknown>;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    const category = typeof item.category === 'string' ? item.category.trim() : '';
    if (!title || title.length > 60 || !text || text.length > 1000 || category.length > 40) return null;
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : crypto.randomUUID();
    if (seen.has(id)) id = crypto.randomUUID();
    seen.add(id);
    result.push({ id, title, category, text });
  }
  return result;
}

// GET /api/chat-snippets — any authenticated role
friends.get('/api/chat-snippets', async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);
    const row = await c.env.DB.prepare('SELECT value FROM integration_settings WHERE key = ?').bind(snippetKey(account.id)).first<{ value: string }>();
    if (row?.value) {
      try {
        const stored = normalizeSnippets(JSON.parse(row.value));
        if (stored) return c.json({ success: true, data: stored });
      } catch { /* corrupt value: fall back to the presets */ }
    }
    return c.json({ success: true, data: DEFAULT_CHAT_SNIPPETS });
  } catch (err) {
    console.error('GET /api/chat-snippets error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

// PUT /api/chat-snippets — owner | admin. Body: { snippets: [...] } or a bare array. Max 50.
friends.put('/api/chat-snippets', requireRole('owner', 'admin'), async (c) => {
  try {
    const account = await resolveAccount(c);
    if (!account) return c.json({ success: false, error: 'account not found' }, 404);
    let body: unknown;
    try { body = await c.req.json(); } catch { body = null; }
    const input = Array.isArray(body) ? body : (body as { snippets?: unknown } | null)?.snippets;
    const snippets = normalizeSnippets(input);
    if (!snippets) {
      return c.json({ success: false, error: `snippets must be an array of up to ${MAX_CHAT_SNIPPETS} items, each with title (≤60), text (≤1000) and category (≤40)` }, 400);
    }
    await c.env.DB
      .prepare(
        `INSERT INTO integration_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', datetime('now'))`,
      )
      .bind(snippetKey(account.id), JSON.stringify(snippets))
      .run();
    return c.json({ success: true, data: snippets });
  } catch (err) {
    console.error('PUT /api/chat-snippets error:', err);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

export { friends };
