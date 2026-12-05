import type { Context, Next } from 'hono';
import type { Env } from '../index.js';

// Customer-care writes that the read-only `staff` role may perform: answering a
// conversation, triaging it, tagging, filling in the customer card and driving a
// booking intake. Everything else stays admin-only.
const STAFF_WRITE_RULES: ReadonlyArray<{ method: string; path: RegExp }> = [
  { method: 'POST', path: /^\/api\/friends\/[^/]+\/messages$/ },
  { method: 'PATCH', path: /^\/api\/friends\/[^/]+\/chat-state$/ },
  { method: 'POST', path: /^\/api\/friends\/[^/]+\/tags$/ },
  { method: 'DELETE', path: /^\/api\/friends\/[^/]+\/tags\/[^/]+$/ },
  { method: 'PUT', path: /^\/api\/friends\/[^/]+\/metadata$/ },
  { method: 'POST', path: /^\/api\/booking-intake\/sessions\/start$/ },
  { method: 'PATCH', path: /^\/api\/booking-intake\/sessions\/[^/]+$/ },
];

export function isStaffCareWrite(method: string, path: string): boolean {
  return STAFF_WRITE_RULES.some((rule) => rule.method === method && rule.path.test(path));
}

// Public endpoints have no staff context and enforce their own signed request /
// form checks. `staff` is read-only except for the customer-care writes above
// (tagging can also trigger automations).
export async function permissionMiddleware(c: Context<Env>, next: Next): Promise<Response | void> {
  const staff = c.get('staff');
  if (!staff || staff.role === 'owner') return next();
  const path = new URL(c.req.url).pathname;
  const read = ['GET', 'HEAD', 'OPTIONS'].includes(c.req.method);
  const ownerOnly = /^\/api\/(?:integrations|line-connections|data-deletion)(?:\/|$)/.test(path)
    || /^\/api\/accounts\/[^/]+\/migrate$/.test(path)
    || path.startsWith('/api/internal/');
  if (ownerOnly) return c.json({ success: false, error: 'Owner permission required' }, 403);
  if (staff.role === 'admin' || read) return next();
  if (staff.role === 'staff' && isStaffCareWrite(c.req.method, path)) return next();
  return c.json({ success: false, error: 'Admin permission required' }, 403);
}
