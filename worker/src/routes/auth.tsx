/** Sign-in, sign-out and account settings. */
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv, Ctx, User } from '../types';
import { PRELOGIN_COOKIE, SESSION_COOKIE, adminExists, clientIp, createSession, loginThrottled, recordFailedLogin, requireAuth, revokeSessions, verifyCsrf } from '../lib/auth';
import { hashPassword, passwordProblem, randomToken, safeEqual, verifyPassword } from '../lib/crypto';
import { audit, first, run } from '../lib/db';
import { ProviderError, sendEmail } from '../lib/notify';
import { oneLine, safeNextPath } from '../lib/validate';
import { page } from '../lib/view';
import { AccountPage, LoginPage } from '../ui/pages/auth';

export const authRoutes = new Hono<AppEnv>();

const AUDIENCES: Record<string, [string, string]> = {
  admin: ['Administrator sign in', 'Manage every business, QR code and notification from one place.'],
  owner: ['Business owner sign in', 'Read the private feedback your customers send and download your QR code.'],
  '': ['Welcome back', 'Administrators and business owners use the same sign-in.'],
};

function loginPage(c: Ctx, audience = '', error?: string, email = '', status = 200) {
  const token = getCookie(c, PRELOGIN_COOKIE) || randomToken(24);
  setCookie(c, PRELOGIN_COOKIE, token, { httpOnly: true, secure: c.get('settings').publicBaseUrl.startsWith('https://'), sameSite: 'Strict', path: '/', maxAge: 3600 });
  const [title, subtitle] = AUDIENCES[audience] ?? AUDIENCES[''];
  return c.html(<LoginPage title={title} subtitle={subtitle} error={error} email={email} prelogin={token} next={safeNextPath(c.req.query('next'), '')} audience={audience} />, status as 200);
}

for (const [path, audience] of [['/login', ''], ['/admin/login', 'admin'], ['/owner/login', 'owner']] as const) {
  authRoutes.get(path, async (c) => {
    if (c.get('auth')) return c.redirect('/dashboard', 303);
    if (!(await adminExists(c.env.DB))) return c.redirect('/setup', 303);
    return loginPage(c, audience);
  });
}

authRoutes.post('/login', async (c) => {
  const form = await c.req.parseBody();
  const get = (k: string) => String(form[k] ?? '');
  const audience = ['admin', 'owner'].includes(get('audience')) ? get('audience') : '';
  const email = get('email').trim().toLowerCase().slice(0, 254);
  const cookie = getCookie(c, PRELOGIN_COOKIE) || '';
  if (!cookie || !get('prelogin') || !safeEqual(cookie, get('prelogin'))) return loginPage(c, audience, 'Your sign-in form expired. Try again.', email, 400);
  const ip = clientIp(c);
  if (await loginThrottled(c, ip, email)) return loginPage(c, audience, 'Too many sign-in attempts. Wait 15 minutes and try again.', email, 429);
  const user = email ? await first<User>(c.env.DB, 'SELECT * FROM users WHERE email = ?', email) : null;
  const ok = await verifyPassword(user?.password_hash, get('password').slice(0, 256));
  if (!user || !user.active || !ok) {
    await recordFailedLogin(c, ip, email);
    return loginPage(c, audience, "That email and password don't match an active account.", email, 401);
  }
  await createSession(c, user);
  return c.redirect(safeNextPath(get('next'), '/dashboard'), 303);
});

authRoutes.post('/logout', async (c) => {
  const auth = requireAuth(c);
  verifyCsrf(auth, (await c.req.parseBody()).csrf_token);
  await run(c.env.DB, 'DELETE FROM login_sessions WHERE id = ?', auth.sessionId);
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.redirect('/login', 303);
});

authRoutes.get('/dashboard', (c) => c.redirect(requireAuth(c).isAdmin ? '/admin' : '/app', 303));

authRoutes.post('/ui/sidebar', async (c) => {
  const auth = requireAuth(c);
  const body = await c.req.json<{ collapsed?: boolean; csrf?: string }>().catch(() => ({} as { collapsed?: boolean; csrf?: string }));
  verifyCsrf(auth, body.csrf);
  setCookie(c, 'rs_sb', body.collapsed ? '1' : '0', { path: '/', maxAge: 31536000, sameSite: 'Lax' });
  return c.json({ ok: true });
});

const accountPage = (c: Ctx, errors: Record<string, string> = {}, status = 200, result?: { ok: boolean; message: string }) => {
  const auth = requireAuth(c);
  const s = c.get('settings');
  return page(c, auth, { title: 'Account settings', nav: 'account', crumbs: <span aria-current="page">Account settings</span> },
    <AccountPage auth={auth} errors={errors} email={{ provider: s.emailProvider, configured: s.emailConfigured, result }} />, status);
};

authRoutes.get('/account', (c) => accountPage(c));

authRoutes.post('/account/profile', async (c) => {
  const auth = requireAuth(c);
  const form = await c.req.parseBody();
  verifyCsrf(auth, form.csrf_token);
  await run(c.env.DB, 'UPDATE users SET name = ? WHERE id = ?', oneLine(form.name, 120), auth.user.id);
  return c.redirect('/account?notice=saved', 303);
});

authRoutes.post('/account/test-email', async (c) => {
  const auth = requireAuth(c);
  if (!auth.isAdmin) return c.redirect('/account', 303);
  verifyCsrf(auth, (await c.req.parseBody()).csrf_token);
  const s = c.get('settings');
  if (!s.emailConfigured) return accountPage(c, {}, 400, { ok: false, message: 'Email delivery is not configured yet.' });
  try {
    await sendEmail(c.env, s, {
      to: auth.user.email,
      subject: 'ReviewScan test email',
      text: 'This is a ReviewScan email delivery test. No action is needed.',
      html: '<p>This is a ReviewScan email delivery test. No action is needed.</p>',
    });
    return accountPage(c, {}, 200, { ok: true, message: `The mail service accepted a test message for ${auth.user.email}. Check that inbox (and spam) to confirm delivery.` });
  } catch (e) {
    const detail = e instanceof ProviderError ? e.detail.message : 'Unexpected email error.';
    return accountPage(c, {}, 502, { ok: false, message: `Test email failed: ${detail}` });
  }
});

authRoutes.post('/account/password', async (c) => {
  const auth = requireAuth(c);
  const form = await c.req.parseBody();
  verifyCsrf(auth, form.csrf_token);
  const get = (k: string) => String(form[k] ?? '').slice(0, 256);
  const errors: Record<string, string> = {};
  if (!(await verifyPassword(auth.user.password_hash, get('current_password')))) errors.current_password = 'Your current password is incorrect.';
  else if (get('new_password') !== get('confirm_password')) errors.confirm_password = "The new passwords don't match.";
  else {
    const problem = passwordProblem(get('new_password'), auth.user.email);
    if (problem) errors.new_password = problem;
  }
  if (Object.keys(errors).length) return accountPage(c, errors, 400);
  const hash = await hashPassword(get('new_password'), c.get('settings').pbkdf2Iterations);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, auth.user.id),
    c.env.DB.prepare('DELETE FROM login_sessions WHERE user_id = ?').bind(auth.user.id),
    audit(c.env.DB, auth.user, 'account.password_changed', 'user', auth.user.id),
  ]);
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.redirect('/login', 303);
});

export { revokeSessions };
