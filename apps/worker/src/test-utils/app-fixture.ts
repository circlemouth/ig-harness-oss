import { vi } from 'vitest';
import { createStaffMember } from '@ig-harness/db';
import worker from '../index.js';
import { testDatabase } from './d1.js';

/** Fake Instagram client covering every send used by chat ops + booking intake. */
export function fakeIgClient() {
  return {
    sendText: vi.fn(async (..._args: unknown[]) => ({ message_id: 'text-1' })),
    sendPrivateReply: vi.fn(async (..._args: unknown[]) => ({ message_id: 'pr-1' })),
    getCommentTimestamp: vi.fn(async (..._args: unknown[]) => new Date().toISOString()),
    sendQuickReply: vi.fn(async (..._args: unknown[]) => ({ message_id: 'quick-1' })),
    sendRichMessage: vi.fn(async (..._args: unknown[]) => ({ sentBlocks: 1 })),
    sendImage: vi.fn(async (..._args: unknown[]) => ({ message_id: 'image-1' })),
    sendGenericTemplate: vi.fn(async (..._args: unknown[]) => ({ message_id: 'template-1' })),
    getUserProfile: vi.fn(async (..._args: unknown[]) => ({ username: 'person', name: 'Person', is_user_follow_business: true })),
  };
}

/**
 * The real worker app on an in-memory SQLite DB built from the migrated schema,
 * with one IG account ('a') and one follower (id 1) whose 24h window is open.
 * Tests that call routes using the account client must
 * `vi.mock('../../lib/accounts.js')` and return `client` from getAccountClient.
 */
export async function appFixture() {
  const { sqlite, db } = await testDatabase();
  const now = new Date().toISOString();
  sqlite.exec(
    `INSERT INTO ig_accounts(id,ig_user_id,access_token,is_default,created_at,updated_at) VALUES('a','111','test',1,'2026-01-01','2026-01-01');
     INSERT INTO ig_accounts(id,ig_user_id,access_token,is_default,created_at,updated_at) VALUES('b','222','test',0,'2026-01-01','2026-01-01')`,
  );
  sqlite
    .prepare("INSERT INTO followers(id,igsid,username,name,account_id,last_inbound_at,is_following) VALUES(1,'user-1','alice','Alice Sato','a',?,1)")
    .run(now);
  const env: any = {
    DB: db,
    API_KEY: 'owner-key',
    IG_APP_SECRET: 'app-secret',
    IG_USER_ID: '',
    IG_ACCESS_TOKEN: '',
    IG_VERIFY_TOKEN: 'verify',
    TOKEN_ENCRYPTION_KEY: btoa('01234567890123456789012345678901'),
    ADMIN_ORIGINS: 'https://admin.example',
    WORKER_URL: 'https://worker.example',
  };
  const context: any = { waitUntil: (promise: Promise<unknown>) => promise.catch(() => {}), passThroughOnException() {} };
  const request = (path: string, init: RequestInit & { key?: string; json?: unknown } = {}) => {
    const { key = 'owner-key', json, ...rest } = init;
    const headers: Record<string, string> = { Authorization: `Bearer ${key}`, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(rest.headers as Record<string, string> | undefined) };
    return worker.fetch(new Request(`https://worker.example${path}`, { ...rest, headers, ...(json !== undefined ? { body: JSON.stringify(json) } : {}) }), env, context);
  };
  const json = async (res: Response) => (await res.json()) as any;
  const staffKey = async (role: 'owner' | 'admin' | 'staff', name: string = role) => (await createStaffMember(db, { name, role, email: `${name}@example.invalid` } as any)).api_key;
  return { sqlite, db, env, request, json, staffKey };
}
