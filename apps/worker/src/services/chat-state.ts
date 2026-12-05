// Per-follower inbox state (follower_chat_state, migration 0028).
//
// Every helper here is best-effort for the webhook hot path: a missing table
// (worker deployed before the migration ran) or a transient D1 error must never
// break inbound DM handling, so reads fall back to "not paused" and writes are
// swallowed.

export const CHAT_STATUSES = ['unread', 'in_progress', 'resolved'] as const;
export type ChatStatus = (typeof CHAT_STATUSES)[number];

export function isChatStatus(value: unknown): value is ChatStatus {
  return typeof value === 'string' && (CHAT_STATUSES as readonly string[]).includes(value);
}

/** Same format as the column defaults: YYYY-MM-DDTHH:MM:SSZ. */
export function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * A customer message arrived: flag the conversation unread. Notes, assignee and
 * the auto-reply pause switch of an existing row are preserved.
 */
export async function markChatUnread(db: D1Database, followerId: number | string, accountId: string): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO follower_chat_state (follower_id, account_id, status, updated_at)
         VALUES (?, ?, 'unread', ?)
         ON CONFLICT(follower_id) DO UPDATE SET status = 'unread', updated_at = excluded.updated_at`,
      )
      .bind(followerId, accountId, nowIso())
      .run();
  } catch (err) {
    console.error('[chat-state] markChatUnread failed:', err);
  }
}

/** True when staff paused automated replies for this single conversation. */
export async function isAutoReplyPaused(db: D1Database, followerId: number | string): Promise<boolean> {
  try {
    const row = await db
      .prepare('SELECT auto_reply_paused FROM follower_chat_state WHERE follower_id = ?')
      .bind(followerId)
      .first<{ auto_reply_paused: number }>();
    return Number(row?.auto_reply_paused) === 1;
  } catch {
    return false;
  }
}

/** Staff replied: an unread (or absent) conversation becomes "in progress". */
export async function markChatInProgressAfterReply(db: D1Database, followerId: number | string, accountId: string): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO follower_chat_state (follower_id, account_id, status, updated_at)
         VALUES (?, ?, 'in_progress', ?)
         ON CONFLICT(follower_id) DO UPDATE SET
           status = CASE WHEN follower_chat_state.status = 'unread' THEN 'in_progress' ELSE follower_chat_state.status END,
           updated_at = excluded.updated_at`,
      )
      .bind(followerId, accountId, nowIso())
      .run();
  } catch (err) {
    console.error('[chat-state] markChatInProgressAfterReply failed:', err);
  }
}
