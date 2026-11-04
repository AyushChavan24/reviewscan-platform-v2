/** Administrator area: every business on the platform. */
import { Hono } from 'hono';
import { raw } from 'hono/html';
import type { AppEnv, AuditEntry, Auth, Business, Ctx, Feedback, User } from '../types';
import { HttpError } from '../types';
import { isLocalOrigin } from '../env';
import { requireAdmin, verifyCsrf } from '../lib/auth';
import { parseBusinessForm, slugTaken, uniqueSlug } from '../lib/businesses';
import { hashPassword, passwordProblem } from '../lib/crypto';
import { all, audit, first, likeTerm, nowIso, paginate } from '../lib/db';
import { type Suggestion, defaultSuggestions, replaceSuggestionStatements, validateSuggestion } from '../lib/suggestions';
import { RESERVED_SLUGS, normalizeEmail, oneLine, slugOk } from '../lib/validate';
import { crumb, page } from '../lib/view';
import { BrandStyles } from '../ui/components';
import { BusinessDetail, BusinessForm, BusinessList, Dashboard, SuggestionsEditor, swatchCss } from '../ui/pages/admin';
import { AllFeedback, AuditLog, QrIndex } from '../ui/pages/shared';

export const adminRoutes = new Hono<AppEnv>();

const FEEDBACK_WITH_BUSINESS = `SELECT f.*, b.name AS business_name, b.accent AS business_accent FROM feedback f JOIN businesses b ON b.id = f.business_id`;

async function businessOr404(c: Ctx, id: string): Promise<Business> {
  const n = Number(id);
  const b = Number.isInteger(n) ? await first<Business>(c.env.DB, 'SELECT * FROM businesses WHERE id = ?', n) : null;
  if (!b) throw new HttpError(404, 'Business not found.');
  return b;
}

async function formBody(c: Ctx, auth: Auth) {
  const form = await c.req.parseBody({ all: true });
  verifyCsrf(auth, Array.isArray(form.csrf_token) ? form.csrf_token[0] : form.csrf_token);
  return form as Record<string, string | string[]>;
}

const one = (v: unknown) => (Array.isArray(v) ? String(v[0] ?? '') : String(v ?? ''));
const reviewUrl = (c: Ctx, b: Pick<Business, 'slug'>) => `${c.get('settings').publicBaseUrl}/r/${b.slug}`;

// ---------------------------------------------------------------- dashboard

adminRoutes.get('/admin', async (c) => {
  const auth = requireAdmin(c);
  const db = c.env.DB;
  const s = c.get('settings');
  const [m, recentFeedback, recentBusinesses, activity] = await Promise.all([
    first<Record<string, number>>(db, `SELECT
        (SELECT COUNT(*) FROM businesses WHERE archived_at IS NULL) AS businesses,
        (SELECT COUNT(*) FROM businesses WHERE active = 1 AND archived_at IS NULL) AS active,
        (SELECT COUNT(*) FROM feedback) AS feedback,
        (SELECT COUNT(*) FROM feedback WHERE created_at >= ?) AS week,
        (SELECT COUNT(*) FROM feedback WHERE email_status IN ('pending','sending')) AS pending,
        (SELECT COUNT(*) FROM feedback WHERE email_status = 'failed') AS failed,
        (SELECT COUNT(*) FROM businesses WHERE google_review_url = '' AND archived_at IS NULL) AS no_google,
        (SELECT COUNT(*) FROM businesses WHERE owner_email = '' AND archived_at IS NULL) AS no_email`, nowIso(-7 * 86400_000)),
    all<Feedback>(db, `${FEEDBACK_WITH_BUSINESS} ORDER BY f.created_at DESC, f.id DESC LIMIT 6`),
    all<Business & { feedback_count: number }>(db, `SELECT b.*, (SELECT COUNT(*) FROM feedback f WHERE f.business_id = b.id) AS feedback_count FROM businesses b WHERE b.archived_at IS NULL ORDER BY b.created_at DESC, b.id DESC LIMIT 5`),
    all<AuditEntry>(db, 'SELECT * FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT 5'),
  ]);
  const metrics = {
    businesses: m?.businesses ?? 0, active: m?.active ?? 0, inactive: (m?.businesses ?? 0) - (m?.active ?? 0),
    feedback: m?.feedback ?? 0, week: m?.week ?? 0, pending: m?.pending ?? 0, failed: m?.failed ?? 0,
  };
  const attention = {
    failed: metrics.failed, noGoogle: m?.no_google ?? 0, noOwnerEmail: m?.no_email ?? 0, inactive: metrics.inactive,
    emailConfigured: s.emailConfigured, localOrigin: isLocalOrigin(s.publicBaseUrl), origin: s.publicBaseUrl,
  };
  return page(c, auth, {
    title: 'Dashboard', nav: 'dashboard', crumbs: crumb([['Dashboard']]),
    head: <BrandStyles nonce={c.get('nonce')} items={[...recentBusinesses, ...recentFeedback.map((f) => ({ id: f.business_id, accent: f.business_accent || '' }))]} />,
  }, <Dashboard auth={auth} d={{ metrics, attention, recentFeedback, recentBusinesses, activity }} />);
});

// ---------------------------------------------------------------- businesses

adminRoutes.get('/admin/businesses', async (c) => {
  const auth = requireAdmin(c);
  const url = new URL(c.req.url);
  const q = (c.req.query('q') || '').trim().slice(0, 80);
  const status = ['active', 'inactive'].includes(c.req.query('status') || '') ? c.req.query('status')! : 'all';
  const filter = ['no-google', 'no-email'].includes(c.req.query('filter') || '') ? c.req.query('filter')! : '';
  const where: string[] = ['b.archived_at IS NULL'];
  const params: unknown[] = [];
  if (q) {
    where.push(`(lower(b.name) LIKE ? ESCAPE '\\' OR b.slug LIKE ? ESCAPE '\\' OR lower(b.owner_email) LIKE ? ESCAPE '\\')`);
    params.push(likeTerm(q), likeTerm(q), likeTerm(q));
  }
  if (filter === 'no-google') where.push("b.google_review_url = ''");
  if (filter === 'no-email') where.push("b.owner_email = ''");
  const base = ` WHERE ${where.join(' AND ')}`;
  const statusClause = status === 'all' ? '' : `${base ? ' AND' : ' WHERE'} b.active = ${status === 'active' ? 1 : 0}`;
  const pg = await paginate<Business & { feedback_count: number; unread_count: number; failed_count: number }>(
    c.env.DB,
    `SELECT b.*,
       (SELECT COUNT(*) FROM feedback f WHERE f.business_id = b.id) AS feedback_count,
       (SELECT COUNT(*) FROM feedback f WHERE f.business_id = b.id AND f.read_at IS NULL) AS unread_count,
       (SELECT COUNT(*) FROM feedback f WHERE f.business_id = b.id AND f.email_status = 'failed') AS failed_count
     FROM businesses b${base}${statusClause} ORDER BY b.name COLLATE NOCASE`,
    `SELECT COUNT(*) FROM businesses b${base}${statusClause}`,
    params, Number(c.req.query('page')) || 1, 15,
  );
  const counts = await first<{ all: number; active: number; inactive: number }>(c.env.DB,
    `SELECT COUNT(*) AS "all", SUM(CASE WHEN b.active = 1 THEN 1 ELSE 0 END) AS active, SUM(CASE WHEN b.active = 0 THEN 1 ELSE 0 END) AS inactive FROM businesses b${base}`, ...params);
  return page(c, auth, {
    title: 'Businesses', nav: 'businesses', crumbs: crumb([['Businesses']]),
    head: <BrandStyles nonce={c.get('nonce')} items={pg.items} />,
  }, <BusinessList items={pg.items} page={pg} q={q} status={status} filter={filter} url={url} csrf={auth.csrf} base={c.get('settings').publicBaseUrl}
    counts={{ all: counts?.all ?? 0, active: counts?.active ?? 0, inactive: counts?.inactive ?? 0 }} />);
});

adminRoutes.get('/admin/api/slug', async (c) => {
  requireAdmin(c);
  const slug = (c.req.query('slug') || '').trim().toLowerCase().slice(0, 80);
  if (slug) {
    const valid = slugOk(slug) && !RESERVED_SLUGS.has(slug);
    const available = valid && !(await slugTaken(c.env.DB, slug));
    return c.json({ slug, valid, available, suggestion: valid && !available ? await uniqueSlug(c.env.DB, slug) : slug });
  }
  return c.json({ slug: await uniqueSlug(c.env.DB, c.req.query('name') || 'business'), valid: true, available: true });
});

const formHead = (c: Ctx, accent: string) => (
  <style nonce={c.get('nonce')}>{raw(swatchCss() + (/^#[0-9a-fA-F]{6}$/.test(accent) ? `#preview{--brand:${accent}}` : ''))}</style>
);

adminRoutes.get('/admin/businesses/new', (c) => {
  const auth = requireAdmin(c);
  return page(c, auth, { title: 'Add business', nav: 'businesses', crumbs: crumb([['Businesses', '/admin/businesses'], ['Add business']]), head: formHead(c, '#5036F5') },
    <BusinessForm csrf={auth.csrf} values={{ accent: '#5036F5', industry: 'general', active: true, monthly_ai_allowance: 150 }} errors={{}} />);
});

adminRoutes.post('/admin/businesses/new', async (c) => {
  const auth = requireAdmin(c);
  const form = await formBody(c, auth);
  const flat = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, one(v)]));
  const parsed = await parseBusinessForm(c.env.DB, flat);
  if (!parsed.ok) {
    return page(c, auth, { title: 'Add business', nav: 'businesses', crumbs: crumb([['Businesses', '/admin/businesses'], ['Add business']]), head: formHead(c, parsed.values.accent) },
      <BusinessForm csrf={auth.csrf} values={parsed.values} errors={parsed.errors} />, 422);
  }
  const v = parsed.values;
  const now = nowIso();
  const created = await first<Business>(c.env.DB,
    `INSERT INTO businesses (slug, name, industry, business_type, location, website, google_review_url, owner_email, logo_url, accent, welcome_message, active, monthly_ai_allowance, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    v.slug, v.name, v.industry, v.business_type, v.location, v.website, v.google_review_url, v.owner_email, v.logo_url, v.accent, v.welcome_message, v.active ? 1 : 0, v.monthly_ai_allowance, now, now);
  if (!created) throw new HttpError(500, 'The business could not be saved.');
  await c.env.DB.batch([
    ...replaceSuggestionStatements(c.env.DB, created.id, defaultSuggestions(v.industry, v.name), now),
    audit(c.env.DB, auth.user, 'business.created', 'business', created.id, created.slug),
  ]);
  return c.redirect(`/admin/businesses/${created.id}?notice=created`, 303);
});

async function detailPage(c: Ctx, auth: Auth, b: Business, errors: Record<string, string> = {}, ownerForm?: { email: string; name: string }, status = 200) {
  const [counts, owners, recent, suggestions, aiUsage] = await Promise.all([
    first<{ total: number; unread: number; failed: number }>(c.env.DB,
      `SELECT COUNT(*) AS total, SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) AS unread, SUM(CASE WHEN email_status = 'failed' THEN 1 ELSE 0 END) AS failed FROM feedback WHERE business_id = ?`, b.id),
    all<User>(c.env.DB, 'SELECT u.* FROM users u JOIN business_members m ON m.user_id = u.id WHERE m.business_id = ? ORDER BY u.email', b.id),
    all<Feedback>(c.env.DB, 'SELECT * FROM feedback WHERE business_id = ? ORDER BY created_at DESC, id DESC LIMIT 5', b.id),
    all<Suggestion>(c.env.DB, 'SELECT title, category, text FROM review_suggestions WHERE business_id = ? ORDER BY position, id', b.id),
    first<{ used: number; successful: number; failed: number }>(c.env.DB, `SELECT COUNT(*) AS used, SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS successful, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed FROM ai_usage WHERE business_id = ? AND created_at >= ?`, b.id, `${nowIso().slice(0, 7)}-01 00:00:00`),
  ]);
  return page(c, auth, {
    title: b.name, nav: 'businesses', crumbs: crumb([['Businesses', '/admin/businesses'], [b.name]]),
    head: <BrandStyles nonce={c.get('nonce')} items={[b]} />,
  }, <BusinessDetail csrf={auth.csrf} b={b} url={reviewUrl(c, b)} counts={{ total: counts?.total ?? 0, unread: counts?.unread ?? 0, failed: counts?.failed ?? 0 }}
    owners={owners} recent={recent} suggestions={suggestions} aiUsage={{ used: aiUsage?.used ?? 0, successful: aiUsage?.successful ?? 0, failed: aiUsage?.failed ?? 0 }} errors={errors} ownerForm={ownerForm} />, status);
}

adminRoutes.get('/admin/businesses/:id', async (c) => {
  const auth = requireAdmin(c);
  return detailPage(c, auth, await businessOr404(c, c.req.param('id')));
});

adminRoutes.get('/admin/businesses/:id/edit', async (c) => {
  const auth = requireAdmin(c);
  const b = await businessOr404(c, c.req.param('id'));
  return page(c, auth, { title: `Edit ${b.name}`, nav: 'businesses', crumbs: crumb([['Businesses', '/admin/businesses'], [b.name, `/admin/businesses/${b.id}`], ['Edit']]), head: formHead(c, b.accent) },
    <BusinessForm csrf={auth.csrf} business={b} values={{ ...b, active: Boolean(b.active) }} errors={{}} />);
});

adminRoutes.post('/admin/businesses/:id/edit', async (c) => {
  const auth = requireAdmin(c);
  const b = await businessOr404(c, c.req.param('id'));
  const form = await formBody(c, auth);
  const parsed = await parseBusinessForm(c.env.DB, Object.fromEntries(Object.entries(form).map(([k, v]) => [k, one(v)])), b);
  if (!parsed.ok) {
    return page(c, auth, { title: `Edit ${b.name}`, nav: 'businesses', crumbs: crumb([['Businesses', '/admin/businesses'], [b.name, `/admin/businesses/${b.id}`], ['Edit']]), head: formHead(c, parsed.values.accent) },
      <BusinessForm csrf={auth.csrf} business={b} values={parsed.values} errors={parsed.errors} />, 422);
  }
  const v = parsed.values;
  const changed = (['name', 'industry', 'business_type', 'location', 'website', 'google_review_url', 'owner_email', 'logo_url', 'accent', 'welcome_message', 'monthly_ai_allowance'] as const).filter((k) => b[k] !== v[k]);
  if (Boolean(b.active) !== v.active) changed.push('active' as never);
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE businesses SET name = ?, industry = ?, business_type = ?, location = ?, website = ?, google_review_url = ?, owner_email = ?, logo_url = ?, accent = ?, welcome_message = ?, active = ?, monthly_ai_allowance = ?, updated_at = ? WHERE id = ?`)
      .bind(v.name, v.industry, v.business_type, v.location, v.website, v.google_review_url, v.owner_email, v.logo_url, v.accent, v.welcome_message, v.active ? 1 : 0, v.monthly_ai_allowance, nowIso(), b.id),
    ...(changed.length ? [audit(c.env.DB, auth.user, 'business.updated', 'business', b.id, changed.join(', '))] : []),
  ]);
  return c.redirect(`/admin/businesses/${b.id}?notice=saved`, 303);
});

adminRoutes.post('/admin/businesses/:id/status', async (c) => {
  const auth = requireAdmin(c);
  const b = await businessOr404(c, c.req.param('id'));
  const form = await formBody(c, auth);
  const active = one(form.active) === '1';
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE businesses SET active = ?, updated_at = ? WHERE id = ?').bind(active ? 1 : 0, nowIso(), b.id),
    audit(c.env.DB, auth.user, active ? 'business.activated' : 'business.deactivated', 'business', b.id, b.slug),
  ]);
  const next = one(form.next);
  const target = next.startsWith('/admin/') && !next.startsWith('//') ? next : `/admin/businesses/${b.id}`;
  return c.redirect(`${target}${target.includes('?') ? '&' : '?'}notice=${active ? 'activated' : 'deactivated'}`, 303);
});

adminRoutes.post('/admin/businesses/:id/delete', async (c) => {
  const auth = requireAdmin(c);
  const b = await businessOr404(c, c.req.param('id'));
  const form = await formBody(c, auth);
  if (one(form.confirm).trim() !== b.slug) throw new HttpError(400, 'Type the business address exactly to confirm deletion.');
  await c.env.DB.batch([
    audit(c.env.DB, auth.user, 'business.archived', 'business', b.id, b.slug),
    c.env.DB.prepare('UPDATE businesses SET active = 0, archived_at = ?, updated_at = ? WHERE id = ?').bind(nowIso(), nowIso(), b.id),
  ]);
  return c.redirect('/admin/businesses?notice=deleted', 303);
});

// ---------------------------------------------------------------- suggestions

adminRoutes.get('/admin/businesses/:id/suggestions', async (c) => {
  const auth = requireAdmin(c);
  const b = await businessOr404(c, c.req.param('id'));
  const rows = await all<Suggestion>(c.env.DB, 'SELECT title, category, text FROM review_suggestions WHERE business_id = ? ORDER BY position, id', b.id);
  return page(c, auth, { title: `Suggestions · ${b.name}`, nav: 'businesses', crumbs: crumb([['Businesses', '/admin/businesses'], [b.name, `/admin/businesses/${b.id}`], ['Suggestions']]) },
    <SuggestionsEditor csrf={auth.csrf} b={b} rows={rows} />);
});

adminRoutes.post('/admin/businesses/:id/suggestions', async (c) => {
  const auth = requireAdmin(c);
  const b = await businessOr404(c, c.req.param('id'));
  const form = await formBody(c, auth);
  const list = (k: string) => (Array.isArray(form[k]) ? (form[k] as string[]) : form[k] !== undefined ? [String(form[k])] : []);
  const titles = list('title');
  const cats = list('category');
  const texts = list('text');
  const raw = titles.map((t, i) => ({ title: String(t), category: String(cats[i] ?? ''), text: String(texts[i] ?? '') }))
    .filter((r) => r.title.trim() || r.text.trim());
  let rows: Suggestion[];
  try {
    if (raw.length < 1 || raw.length > 30) throw new Error('Keep between 1 and 30 suggestions.');
    rows = raw.map((r) => validateSuggestion(r.title, r.category, r.text));
  } catch (e) {
    return page(c, auth, { title: `Suggestions · ${b.name}`, nav: 'businesses', crumbs: crumb([['Businesses', '/admin/businesses'], [b.name, `/admin/businesses/${b.id}`], ['Suggestions']]) },
      <SuggestionsEditor csrf={auth.csrf} b={b} rows={raw} error={(e as Error).message} />, 422);
  }
  await c.env.DB.batch([
    ...replaceSuggestionStatements(c.env.DB, b.id, rows, nowIso()),
    audit(c.env.DB, auth.user, 'suggestions.updated', 'business', b.id, `${rows.length} suggestions`),
  ]);
  return c.redirect(`/admin/businesses/${b.id}/suggestions?notice=suggestions`, 303);
});

adminRoutes.post('/admin/businesses/:id/suggestions/reset', async (c) => {
  const auth = requireAdmin(c);
  const b = await businessOr404(c, c.req.param('id'));
  await formBody(c, auth);
  await c.env.DB.batch([
    ...replaceSuggestionStatements(c.env.DB, b.id, defaultSuggestions(b.industry, b.name), nowIso()),
    audit(c.env.DB, auth.user, 'suggestions.reset', 'business', b.id, b.industry),
  ]);
  return c.redirect(`/admin/businesses/${b.id}/suggestions?notice=suggestions_reset`, 303);
});

// ---------------------------------------------------------------- owner access

adminRoutes.post('/admin/businesses/:id/owners', async (c) => {
  const auth = requireAdmin(c);
  const b = await businessOr404(c, c.req.param('id'));
  const form = await formBody(c, auth);
  const ownerForm = { email: one(form.email).trim(), name: oneLine(one(form.name), 120) };
  const fail = (field: string, msg: string) => detailPage(c, auth, b, { [field]: msg }, ownerForm, 422);
  const email = normalizeEmail(ownerForm.email, { allowSpecialUse: !c.get('settings').isProduction });
  if (!email) return fail('email', 'Enter a valid email address.');
  const existing = await first<User>(c.env.DB, 'SELECT * FROM users WHERE email = ?', email.toLowerCase());
  if (existing?.role === 'admin') return fail('email', 'Administrators already see every business.');
  const now = nowIso();
  let userId: number;
  if (existing) {
    if (await first(c.env.DB, 'SELECT id FROM business_members WHERE user_id = ? AND business_id = ?', existing.id, b.id)) return fail('email', 'This owner already has access.');
    userId = existing.id;
    await c.env.DB.prepare('UPDATE users SET active = 1 WHERE id = ?').bind(userId).run();
  } else {
    const problem = passwordProblem(one(form.password), email);
    if (problem) return fail('password', problem);
    const user = await first<User>(c.env.DB, "INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, 'owner', ?) RETURNING *",
      email.toLowerCase(), ownerForm.name, await hashPassword(one(form.password), c.get('settings').pbkdf2Iterations), now);
    userId = user!.id;
  }
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO business_members (user_id, business_id, created_at) VALUES (?, ?, ?)').bind(userId, b.id, now),
    audit(c.env.DB, auth.user, 'owner.granted', 'business', b.id, email.toLowerCase()),
  ]);
  return c.redirect(`/admin/businesses/${b.id}?notice=owner_added#owners`, 303);
});

adminRoutes.post('/admin/businesses/:id/owners/:uid/remove', async (c) => {
  const auth = requireAdmin(c);
  const b = await businessOr404(c, c.req.param('id'));
  await formBody(c, auth);
  const uid = Number(c.req.param('uid'));
  const user = await first<User>(c.env.DB, 'SELECT u.* FROM users u JOIN business_members m ON m.user_id = u.id WHERE m.business_id = ? AND u.id = ?', b.id, uid);
  if (!user) throw new HttpError(404, 'Owner access not found.');
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM business_members WHERE user_id = ? AND business_id = ?').bind(uid, b.id),
    c.env.DB.prepare("UPDATE users SET active = 0 WHERE id = ? AND role = 'owner' AND NOT EXISTS (SELECT 1 FROM business_members WHERE user_id = ?)").bind(uid, uid),
    c.env.DB.prepare('DELETE FROM login_sessions WHERE user_id = ?').bind(uid),
    audit(c.env.DB, auth.user, 'owner.revoked', 'business', b.id, user.email),
  ]);
  return c.redirect(`/admin/businesses/${b.id}?notice=owner_removed#owners`, 303);
});

adminRoutes.post('/admin/businesses/:id/owners/:uid/password', async (c) => {
  const auth = requireAdmin(c);
  const b = await businessOr404(c, c.req.param('id'));
  const form = await formBody(c, auth);
  const uid = Number(c.req.param('uid'));
  const user = await first<User>(c.env.DB, 'SELECT u.* FROM users u JOIN business_members m ON m.user_id = u.id WHERE m.business_id = ? AND u.id = ?', b.id, uid);
  if (!user) throw new HttpError(404, 'Owner access not found.');
  const problem = passwordProblem(one(form.password), user.email);
  if (problem) throw new HttpError(400, problem);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(one(form.password), c.get('settings').pbkdf2Iterations), uid),
    c.env.DB.prepare('DELETE FROM login_sessions WHERE user_id = ?').bind(uid),
    audit(c.env.DB, auth.user, 'owner.password_reset', 'user', uid, user.email),
  ]);
  return c.redirect(`/admin/businesses/${b.id}?notice=password#owners`, 303);
});

// ---------------------------------------------------------------- feedback, QR, audit

adminRoutes.get('/admin/feedback', async (c) => {
  const auth = requireAdmin(c);
  const url = new URL(c.req.url);
  const f = {
    business: Number(c.req.query('business')) || 0,
    rating: Math.min(5, Math.max(0, Number(c.req.query('rating')) || 0)),
    status: ['sent', 'pending', 'failed', 'sending'].includes(c.req.query('status') || '') ? c.req.query('status')! : '',
  };
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.business) { where.push('f.business_id = ?'); params.push(f.business); }
  if (f.rating) { where.push('f.rating = ?'); params.push(f.rating); }
  if (f.status === 'pending') where.push("f.email_status IN ('pending','sending')");
  else if (f.status) { where.push('f.email_status = ?'); params.push(f.status); }
  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const pg = await paginate<Feedback>(c.env.DB, `${FEEDBACK_WITH_BUSINESS}${clause} ORDER BY f.created_at DESC, f.id DESC`,
    `SELECT COUNT(*) FROM feedback f${clause}`, params, Number(c.req.query('page')) || 1, 20);
  const businesses = await all<{ id: number; name: string }>(c.env.DB, 'SELECT id, name FROM businesses ORDER BY name COLLATE NOCASE');
  return page(c, auth, {
    title: 'Private feedback', nav: 'feedback', crumbs: crumb([['Private feedback']]),
    head: <BrandStyles nonce={c.get('nonce')} items={pg.items.map((x) => ({ id: x.business_id, accent: x.business_accent || '' }))} />,
  }, <AllFeedback items={pg.items} page={pg} businesses={businesses} f={f} url={url} />);
});

adminRoutes.post('/admin/feedback/:id/delete', async (c) => {
  const auth = requireAdmin(c);
  await formBody(c, auth);
  const fb = await first<Feedback>(c.env.DB, 'SELECT * FROM feedback WHERE id = ?', Number(c.req.param('id')));
  if (!fb) throw new HttpError(404, 'Feedback not found.');
  await c.env.DB.batch([
    audit(c.env.DB, auth.user, 'feedback.deleted', 'feedback', fb.id, `business ${fb.business_id}`),
    c.env.DB.prepare('DELETE FROM feedback WHERE id = ?').bind(fb.id),
  ]);
  return c.redirect(`/app/businesses/${fb.business_id}/feedback?notice=deleted`, 303);
});

adminRoutes.get('/admin/qr', async (c) => {
  const auth = requireAdmin(c);
  const q = (c.req.query('q') || '').trim().slice(0, 80);
  const clause = q ? ` WHERE archived_at IS NULL AND (lower(name) LIKE ? ESCAPE '\\' OR slug LIKE ? ESCAPE '\\')` : ' WHERE archived_at IS NULL';
  const params = q ? [likeTerm(q), likeTerm(q)] : [];
  const pg = await paginate<Business>(c.env.DB, `SELECT * FROM businesses${clause} ORDER BY name COLLATE NOCASE`, `SELECT COUNT(*) FROM businesses${clause}`, params, Number(c.req.query('page')) || 1, 12);
  const s = c.get('settings');
  return page(c, auth, { title: 'QR codes', nav: 'qr', crumbs: crumb([['QR codes']]), head: <BrandStyles nonce={c.get('nonce')} items={pg.items} /> },
    <QrIndex items={pg.items} page={pg} q={q} base={s.publicBaseUrl} localOrigin={isLocalOrigin(s.publicBaseUrl)} />);
});

adminRoutes.get('/admin/audit', async (c) => {
  const auth = requireAdmin(c);
  const pg = await paginate<AuditEntry>(c.env.DB, 'SELECT * FROM audit_logs ORDER BY created_at DESC, id DESC', 'SELECT COUNT(*) FROM audit_logs', [], Number(c.req.query('page')) || 1, 30);
  return page(c, auth, { title: 'Activity log', nav: 'audit', crumbs: crumb([['Activity log']]) }, <AuditLog items={pg.items} page={pg} />);
});

