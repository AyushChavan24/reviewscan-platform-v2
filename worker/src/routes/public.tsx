/** Public routes: health, customer review pages, feedback API, privacy, first-run setup. */
import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { AppEnv, Business } from '../types';
import { HttpError } from '../types';
import { adminExists, clientIp, createSession } from '../lib/auth';
import { formTokenAge, hashPassword, keyedHash, passwordProblem, safeEqual, signFormToken } from '../lib/crypto';
import { all, audit, first, minutesAgo, nowIso, scalar } from '../lib/db';
import { LANGS, TOPIC_KEYS, pickLang } from '../lib/i18n';
import { deliverNotification } from '../lib/notify';
import type { Suggestion } from '../lib/suggestions';
import { PLACEHOLDER_RE, cleanPhone, cleanText, normalizeEmail, oneLine } from '../lib/validate';
import { PausedPage, PrivacyPage, ReviewPage } from '../ui/review';
import { SetupPage } from '../ui/pages/auth';
import type { User } from '../types';

export const publicRoutes = new Hono<AppEnv>();

const URL_RE = /https?:\/\/|www\./gi;
const BUSINESS_BURST_PER_MINUTE = 30;

publicRoutes.get('/healthz', (c) => c.json({ status: 'ok' }));

publicRoutes.get('/readyz', async (c) => {
  try {
    await c.env.DB.prepare('SELECT 1').first();
    return c.json({ status: 'ok' });
  } catch {
    return c.json({ status: 'unavailable' }, 503);
  }
});

publicRoutes.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));
publicRoutes.get('/favicon.ico', (c) => c.redirect('/static/favicon.svg', 301));
publicRoutes.get('/', async (c) => c.redirect(c.get('auth') ? '/dashboard' : (await adminExists(c.env.DB)) ? '/login' : '/setup', 302));
publicRoutes.get('/privacy', (c) => c.html(<PrivacyPage />));

publicRoutes.get('/r/:slug', async (c) => {
  const slug = c.req.param('slug').toLowerCase().slice(0, 80);
  const b = await first<Business>(c.env.DB, 'SELECT * FROM businesses WHERE slug = ?', slug);
  if (!b) throw new HttpError(404, 'This review page does not exist. Check the link or scan the code again.');
  if (!b.active) return c.html(<PausedPage b={b} nonce={c.get('nonce')} />, 404);
  const suggestions = (await all<Suggestion>(c.env.DB, 'SELECT title, category, text FROM review_suggestions WHERE business_id = ? ORDER BY position, id', b.id))
    .filter((s) => !PLACEHOLDER_RE.test(s.text));
  const lang = pickLang(getCookie(c, 'rs_lang'), c.req.header('accept-language'));
  const token = await signFormToken(c.get('settings').secretKey, `feedback:${b.slug}`);
  c.header('Cache-Control', 'no-store');
  return c.html(<ReviewPage b={b} suggestions={suggestions} lang={lang} nonce={c.get('nonce')} formToken={token} />);
});

publicRoutes.post('/api/lang', async (c) => {
  const body = await c.req.json<{ lang?: string }>().catch(() => ({} as { lang?: string }));
  const lang = body.lang && body.lang in LANGS ? body.lang : 'en';
  setCookie(c, 'rs_lang', lang, { path: '/', maxAge: 31536000, sameSite: 'Lax', secure: c.get('settings').publicBaseUrl.startsWith('https://') });
  return c.json({ ok: true, lang });
});

interface FeedbackBody {
  rating?: unknown; message?: unknown; name?: unknown; email?: unknown; phone?: unknown;
  topics?: unknown; website?: unknown; token?: unknown;
}

publicRoutes.post('/api/r/:slug/feedback', async (c) => {
  const s = c.get('settings');
  const slug = c.req.param('slug').toLowerCase().slice(0, 80);
  const b = await first<Business>(c.env.DB, 'SELECT * FROM businesses WHERE slug = ? AND active = 1', slug);
  if (!b) throw new HttpError(404, 'This business is not accepting feedback right now.');
  let body: FeedbackBody;
  try {
    body = await c.req.json<FeedbackBody>();
  } catch {
    throw new HttpError(400, 'Send the form again.');
  }
  if (typeof body !== 'object' || body === null) throw new HttpError(400, 'Send the form again.');

  // Bots fill the hidden field: pretend success, store nothing.
  if (String(body.website ?? '').trim()) return c.json({ ok: true });

  const age = await formTokenAge(s.secretKey, `feedback:${b.slug}`, String(body.token ?? ''));
  if (age === null || age > 86400) throw new HttpError(400, 'This page has expired. Reload it and send your feedback again.');
  if (age < s.feedbackMinSeconds) throw new HttpError(429, 'That was very fast. Wait a moment and send again.');

  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(422, 'Choose a star rating from 1 to 5.');
  const rawMessage = String(body.message ?? '');
  if (rawMessage.length > 3000) throw new HttpError(422, 'Keep your message under 3,000 characters.');
  const message = cleanText(rawMessage, 3000);
  if (message.length < 10) throw new HttpError(422, 'Write at least 10 characters so the team understands what happened.');
  if ((message.match(URL_RE) || []).length > 2) throw new HttpError(422, 'Remove the links from your message and try again.');
  const rawName = String(body.name ?? '');
  if (rawName.length > 120) throw new HttpError(422, 'Keep your name under 80 characters.');
  const name = oneLine(rawName, 80);
  let email = '';
  if (String(body.email ?? '').trim()) {
    const normal = normalizeEmail(String(body.email).slice(0, 254));
    if (!normal) throw new HttpError(422, 'Enter a valid email address, or leave the email field empty.');
    email = normal;
  }
  const phone = cleanPhone(body.phone);
  if (phone === null) throw new HttpError(422, 'Enter a valid phone number, or leave it empty.');
  const topics = Array.isArray(body.topics)
    ? [...new Set(body.topics.map(String).filter((t) => TOPIC_KEYS.has(t)))].slice(0, 7).join(',')
    : '';

  const ipHash = await keyedHash(s.secretKey, `ip:${clientIp(c)}`);
  const counts = await first<{ recent: number; burst: number; dup: number }>(
    c.env.DB,
    `SELECT
       (SELECT COUNT(*) FROM feedback WHERE business_id = ?1 AND ip_hash = ?2 AND created_at >= ?3) AS recent,
       (SELECT COUNT(*) FROM feedback WHERE business_id = ?1 AND created_at >= ?4) AS burst,
       (SELECT COUNT(*) FROM feedback WHERE business_id = ?1 AND ip_hash = ?2 AND message = ?5 AND created_at >= ?6) AS dup`,
    b.id, ipHash, minutesAgo(s.feedbackWindowMinutes), minutesAgo(1), message, minutesAgo(10),
  );
  if ((counts?.dup ?? 0) > 0) return c.json({ ok: true, message: 'Your feedback was already received.' });
  if ((counts?.recent ?? 0) >= s.feedbackRateLimit) throw new HttpError(429, "You've sent several messages already. Please try again later.");
  if ((counts?.burst ?? 0) >= BUSINESS_BURST_PER_MINUTE) throw new HttpError(429, 'Too many messages right now. Please try again in a minute.');

  const row = await first<{ id: number }>(
    c.env.DB,
    `INSERT INTO feedback (business_id, rating, message, name, email, phone, topics, ip_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    b.id, rating, message, name, email, phone, topics, ipHash, nowIso(),
  );
  // Saved. Email happens after the response is sent and never affects the customer.
  if (row) c.executionCtx.waitUntil(deliverNotification(c.env, row.id, { baseUrl: s.publicBaseUrl }).catch(() => null));
  return c.json({ ok: true, message: 'Thank you. Your feedback was sent privately to the team.' });
});

// ---------------------------------------------------------------- first-run setup

publicRoutes.get('/setup', async (c) => {
  if (await adminExists(c.env.DB)) throw new HttpError(404, 'Setup is already complete. Sign in instead.');
  return c.html(<SetupPage configured={Boolean(c.env.SETUP_TOKEN)} errors={{}} values={{}} />);
});

publicRoutes.post('/setup', async (c) => {
  if (await adminExists(c.env.DB)) throw new HttpError(404, 'Setup is already complete. Sign in instead.');
  const s = c.get('settings');
  const form = await c.req.parseBody();
  const get = (k: string) => String(form[k] ?? '');
  const values = { email: get('email').trim(), name: oneLine(get('name'), 120) };
  const errors: Record<string, string> = {};
  const ip = clientIp(c);
  const attempts = Number(await scalar(c.env.DB, 'SELECT COUNT(*) FROM login_attempts WHERE ip_hash = ? AND created_at >= ?',
    await keyedHash(s.secretKey, `setup:${ip}`), minutesAgo(15)));
  if (attempts >= 10) errors.token = 'Too many attempts. Wait 15 minutes and try again.';
  else if (!c.env.SETUP_TOKEN || c.env.SETUP_TOKEN.length < 16 || !safeEqual(get('token'), c.env.SETUP_TOKEN)) {
    errors.token = 'That setup token is not correct.';
    await c.env.DB.prepare('INSERT INTO login_attempts (ip_hash, email_hash, created_at) VALUES (?, ?, ?)')
      .bind(await keyedHash(s.secretKey, `setup:${ip}`), '', nowIso()).run();
  }
  const email = normalizeEmail(values.email, { allowSpecialUse: !s.isProduction });
  if (!email) errors.email = 'Enter a valid email address.';
  const pw = get('password');
  const problem = passwordProblem(pw, email || '');
  if (problem) errors.password = problem;
  else if (pw !== get('confirm')) errors.confirm = "The passwords don't match.";
  if (Object.keys(errors).length) return c.html(<SetupPage configured={Boolean(c.env.SETUP_TOKEN)} errors={errors} values={values} />, 422);
  const now = nowIso();
  const user = await first<User>(c.env.DB,
    "INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?) RETURNING *",
    email!.toLowerCase(), values.name || 'Administrator', await hashPassword(pw, s.pbkdf2Iterations), now);
  await audit(c.env.DB, user, 'admin.setup', 'user', user!.id, user!.email).run();
  await createSession(c, user!);
  return c.redirect('/admin?notice=welcome', 303);
});
