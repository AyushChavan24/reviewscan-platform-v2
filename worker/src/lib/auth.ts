/** Sessions, CSRF, login throttling and tenant access. */
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Auth, Business, Ctx, User } from '../types';
import { HttpError, LoginRequired } from '../types';
import { keyedHash, randomHex, randomToken, safeEqual, sha256Hex } from './crypto';
import { all, first, minutesAgo, nowIso, run, scalar } from './db';

export const SESSION_COOKIE = 'rs_session';
export const PRELOGIN_COOKIE = 'rs_prelogin';

export function clientIp(c: Ctx): string {
  return c.req.header('cf-connecting-ip') || c.req.header('x-real-ip') || 'local';
}

const secureCookies = (c: Ctx) => c.get('settings').publicBaseUrl.startsWith('https://');

export async function createSession(c: Ctx, user: User): Promise<void> {
  const s = c.get('settings');
  const token = randomToken(40);
  const now = nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO login_sessions (user_id, token_hash, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(user.id, await sha256Hex(token), randomHex(24), nowIso(s.sessionHours * 3600_000), now),
    c.env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(now, user.id),
    c.env.DB.prepare('DELETE FROM login_sessions WHERE user_id = ? AND expires_at < ?').bind(user.id, now),
  ]);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true, secure: secureCookies(c), sameSite: 'Lax', path: '/', maxAge: s.sessionHours * 3600,
  });
  deleteCookie(c, PRELOGIN_COOKIE, { path: '/' });
}

export async function loadAuth(c: Ctx): Promise<Auth | null> {
  const raw = getCookie(c, SESSION_COOKIE);
  if (!raw || raw.length > 200) return null;
  const row = await first<User & { session_id: number; csrf_token: string }>(
    c.env.DB,
    `SELECT u.*, s.id AS session_id, s.csrf_token FROM login_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
    await sha256Hex(raw), nowIso(),
  );
  if (!row) return null;
  const isAdmin = row.role === 'admin';
  const businessIds = isAdmin
    ? []
    : (await all<{ business_id: number }>(c.env.DB, 'SELECT business_id FROM business_members WHERE user_id = ? ORDER BY business_id', row.id)).map((r) => r.business_id);
  const { session_id, csrf_token, ...user } = row;
  return { user: user as User, sessionId: session_id, csrf: csrf_token, isAdmin, businessIds };
}

export function requireAuth(c: Ctx): Auth {
  const auth = c.get('auth');
  if (!auth) {
    const url = new URL(c.req.url);
    throw new LoginRequired(c.req.method === 'GET' ? url.pathname + url.search : '');
  }
  return auth;
}

export function requireAdmin(c: Ctx): Auth {
  const auth = requireAuth(c);
  if (!auth.isAdmin) throw new HttpError(403, 'This area is for administrators.');
  return auth;
}

export function verifyCsrf(auth: Auth, token: unknown): void {
  if (typeof token !== 'string' || !token || !safeEqual(auth.csrf, token)) {
    throw new HttpError(403, 'Your form expired. Reload the page and try again.');
  }
}

/** Load a business the signed-in user may see; 404 otherwise (never reveals existence). */
export async function ensureBusinessAccess(c: Ctx, auth: Auth, businessId: number): Promise<Business> {
  if (!Number.isInteger(businessId) || businessId < 1) throw new HttpError(404, 'Business not found.');
  if (!auth.isAdmin && !auth.businessIds.includes(businessId)) throw new HttpError(404, 'Business not found.');
  const business = await first<Business>(c.env.DB, 'SELECT * FROM businesses WHERE id = ? AND archived_at IS NULL', businessId);
  if (!business) throw new HttpError(404, 'Business not found.');
  return business;
}

export async function revokeSessions(db: D1Database, userId: number): Promise<void> {
  await run(db, 'DELETE FROM login_sessions WHERE user_id = ?', userId);
}

export async function loginThrottled(c: Ctx, ip: string, email: string): Promise<boolean> {
  const s = c.get('settings');
  const since = minutesAgo(s.loginWindowMinutes);
  const [ipH, emailH] = await Promise.all([keyedHash(s.secretKey, `ip:${ip}`), keyedHash(s.secretKey, `email:${email}`)]);
  const row = await first<{ by_ip: number; by_email: number }>(
    c.env.DB,
    `SELECT (SELECT COUNT(*) FROM login_attempts WHERE ip_hash = ? AND created_at >= ?) AS by_ip,
            (SELECT COUNT(*) FROM login_attempts WHERE email_hash = ? AND created_at >= ?) AS by_email`,
    ipH, since, emailH, since,
  );
  return (row?.by_ip ?? 0) >= s.loginRateLimit * 2 || (row?.by_email ?? 0) >= s.loginRateLimit;
}

export async function recordFailedLogin(c: Ctx, ip: string, email: string): Promise<void> {
  const s = c.get('settings');
  await run(c.env.DB, 'INSERT INTO login_attempts (ip_hash, email_hash, created_at) VALUES (?, ?, ?)',
    await keyedHash(s.secretKey, `ip:${ip}`), await keyedHash(s.secretKey, `email:${email}`), nowIso());
}

export async function adminExists(db: D1Database): Promise<boolean> {
  return Number(await scalar(db, "SELECT COUNT(*) FROM users WHERE role = 'admin'")) > 0;
}
