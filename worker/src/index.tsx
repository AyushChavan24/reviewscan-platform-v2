/** ReviewScan on Cloudflare Workers — entry point. */
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Env } from './env';
import { settingsFor } from './env';
import type { AppEnv, Ctx } from './types';
import { HttpError, LoginRequired } from './types';
import { loadAuth } from './lib/auth';
import { randomToken } from './lib/crypto';
import { sweepNotifications } from './lib/notify';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { ownerRoutes } from './routes/owner';
import { publicRoutes } from './routes/public';
import { ConfigErrorPage, ErrorPage } from './ui/pages/auth';
import { nowIso } from './lib/db';

const app = new Hono<AppEnv>();
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const wantsJson = (c: Ctx) => new URL(c.req.url).pathname.startsWith('/api/') || (c.req.header('accept') || '').includes('application/json');

app.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  const settings = settingsFor(c.env, url.origin);
  c.set('settings', settings);
  c.set('nonce', randomToken(16));
  c.set('sidebarCollapsed', getCookie(c, 'rs_sb') === '1');

  if (settings.problems.length && url.pathname !== '/healthz') {
    console.error(JSON.stringify({ event: 'config_error', problems: settings.problems }));
    return c.html(<ConfigErrorPage problems={settings.problems} />, 503);
  }
  // Cross-site request guard: browsers always send Origin on POST.
  if (UNSAFE.has(c.req.method)) {
    const origin = c.req.header('origin');
    if (origin && origin !== url.origin && origin !== settings.publicBaseUrl) {
      return c.json({ error: 'Cross-site request blocked.' }, 403);
    }
  }
  c.set('auth', url.pathname === '/healthz' ? null : await loadAuth(c));
  await next();

  const h = c.res.headers;
  const nonce = c.get('nonce');
  h.set('Content-Security-Policy',
    `default-src 'self'; img-src 'self' https: data:; style-src 'self' 'nonce-${nonce}'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  h.set('X-Frame-Options', 'DENY');
  h.set('Permissions-Policy', 'camera=(), geolocation=(), microphone=(), payment=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (url.protocol === 'https:') h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (/^\/(admin|app|account|login|owner|setup|dashboard)/.test(url.pathname) && !h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
});

app.route('/', publicRoutes);
app.route('/', authRoutes);
app.route('/', adminRoutes);
app.route('/', ownerRoutes);

const TITLES: Record<number, string> = { 400: 'Something needs fixing', 403: "You don't have access to this page", 404: 'Page not found', 405: 'Page not found', 409: 'Already done', 422: 'Some details are missing', 429: 'Slow down a moment' };

function errorResponse(c: Ctx, status: number, message: string) {
  if (wantsJson(c)) return c.json({ error: message }, status as 400);
  return c.html(<ErrorPage code={status} title={TITLES[status] || 'Something went wrong'} message={message} signedIn={Boolean(c.get('auth'))} />, status as 400);
}

app.notFound((c) => errorResponse(c, 404, 'The page you asked for does not exist or is no longer available.'));

app.onError((err, c) => {
  if (err instanceof LoginRequired) {
    if (wantsJson(c)) return c.json({ error: 'Sign in required.' }, 401);
    return c.redirect(`/login${err.next ? `?next=${encodeURIComponent(err.next).replace(/%2F/g, '/')}` : ''}`, 303);
  }
  if (err instanceof HttpError) return errorResponse(c, err.status, err.message);
  console.error(JSON.stringify({ event: 'unhandled_error', path: new URL(c.req.url).pathname, error: String((err as Error)?.message || err).slice(0, 300) }));
  return errorResponse(c, 500, 'The server hit an unexpected problem. Please try again in a moment.');
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil((async () => {
      const n = await sweepNotifications(env);
      const retention = Math.min(365, Math.max(1, Number.parseInt(env.REVIEW_RETENTION_DAYS || '90', 10) || 90));
      await env.DB.batch([
        env.DB.prepare('DELETE FROM review_drafts WHERE created_at < ?').bind(nowIso(-retention * 86400_000)),
        env.DB.prepare("UPDATE ai_usage SET status = 'failed', error_code = 'RESERVATION_EXPIRED', completed_at = ? WHERE status = 'reserved' AND created_at < ?").bind(nowIso(), nowIso(-30 * 60_000)),
      ]);
      if (n) console.log(JSON.stringify({ event: 'notification_sweep', processed: n }));
    })());
  },
} satisfies ExportedHandler<Env>;
