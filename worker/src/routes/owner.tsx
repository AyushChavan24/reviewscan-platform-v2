/** Business-scoped pages shared by owners and administrators. Every route checks tenant access server-side. */
import { Hono } from 'hono';
import type { AppEnv, Auth, Business, Ctx, Feedback } from '../types';
import { HttpError } from '../types';
import { isLocalOrigin } from '../env';
import { ensureBusinessAccess, requireAuth, verifyCsrf } from '../lib/auth';
import { all, first, nowIso, paginate, run } from '../lib/db';
import { deliverNotification } from '../lib/notify';
import { cardPdf, cardSvg, qrPng, qrSvg, sheetPdf } from '../lib/qr';
import { crumb, page } from '../lib/view';
import { BrandStyles } from '../ui/components';
import { FeedbackDetail, Inbox, OwnerHome, QrPage } from '../ui/pages/shared';

export const ownerRoutes = new Hono<AppEnv>();

const reviewUrl = (c: Ctx, b: Pick<Business, 'slug'>) => `${c.get('settings').publicBaseUrl}/r/${b.slug}`;

async function feedbackOr404(c: Ctx, auth: Auth, id: string): Promise<{ f: Feedback; b: Business }> {
  const f = await first<Feedback>(c.env.DB, 'SELECT * FROM feedback WHERE id = ?', Number(id) || 0);
  if (!f) throw new HttpError(404, 'Feedback not found.');
  const b = await ensureBusinessAccess(c, auth, f.business_id);
  return { f, b };
}

const businessCrumbs = (auth: Auth, b: Business, last: string) =>
  auth.isAdmin
    ? crumb([['Businesses', '/admin/businesses'], [b.name, `/admin/businesses/${b.id}`], [last]])
    : crumb([[b.name, '/app'], [last]]);

ownerRoutes.get('/app', async (c) => {
  const auth = requireAuth(c);
  if (auth.isAdmin) return c.redirect('/admin', 303);
  const ids = auth.businessIds;
  const marks = ids.map(() => '?').join(',') || 'NULL';
  const businesses = await all<Business & { total: number; unread: number }>(c.env.DB,
    `SELECT b.*, (SELECT COUNT(*) FROM feedback f WHERE f.business_id = b.id) AS total,
       (SELECT COUNT(*) FROM feedback f WHERE f.business_id = b.id AND f.read_at IS NULL) AS unread
     FROM businesses b WHERE b.id IN (${marks}) ORDER BY b.name COLLATE NOCASE`, ...ids);
  const monthStart = `${nowIso().slice(0, 7)}-01 00:00:00`;
  const stats = ids.length
    ? await first<{ total: number; unread: number; month: number; avg: number | null }>(c.env.DB,
      `SELECT COUNT(*) AS total, SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) AS unread,
         SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS month, AVG(rating) AS avg
       FROM feedback WHERE business_id IN (${marks})`, monthStart, ...ids)
    : null;
  const recent = ids.length
    ? await all<Feedback>(c.env.DB, `SELECT f.*, b.name AS business_name FROM feedback f JOIN businesses b ON b.id = f.business_id WHERE f.business_id IN (${marks}) ORDER BY f.created_at DESC, f.id DESC LIMIT 6`, ...ids)
    : [];
  return page(c, auth, { title: 'Overview', nav: 'overview', crumbs: crumb([['Overview']]), head: <BrandStyles nonce={c.get('nonce')} items={businesses} /> },
    <OwnerHome businesses={businesses} recent={recent}
      stats={{ total: stats?.total ?? 0, unread: stats?.unread ?? 0, month: stats?.month ?? 0, avg: stats?.avg ?? null }} />);
});

ownerRoutes.get('/app/businesses/:id/feedback', async (c) => {
  const auth = requireAuth(c);
  const b = await ensureBusinessAccess(c, auth, Number(c.req.param('id')));
  const view = ['unread', 'failed'].includes(c.req.query('view') || '') ? c.req.query('view')! : '';
  const rating = Math.min(5, Math.max(0, Number(c.req.query('rating')) || 0));
  const where = ['business_id = ?'];
  const params: unknown[] = [b.id];
  if (view === 'unread') where.push('read_at IS NULL');
  if (view === 'failed') where.push("email_status = 'failed'");
  if (rating) { where.push('rating = ?'); params.push(rating); }
  const clause = ` WHERE ${where.join(' AND ')}`;
  const [pg, counts] = await Promise.all([
    paginate<Feedback>(c.env.DB, `SELECT * FROM feedback${clause} ORDER BY created_at DESC, id DESC`, `SELECT COUNT(*) FROM feedback${clause}`, params, Number(c.req.query('page')) || 1, 15),
    first<{ total: number; unread: number; failed: number }>(c.env.DB,
      `SELECT COUNT(*) AS total, SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) AS unread, SUM(CASE WHEN email_status = 'failed' THEN 1 ELSE 0 END) AS failed FROM feedback WHERE business_id = ?`, b.id),
  ]);
  return page(c, auth, { title: `Inbox · ${b.name}`, nav: 'feedback', activeBusinessId: b.id, crumbs: businessCrumbs(auth, b, 'Inbox') },
    <Inbox b={b} items={pg.items} page={pg} view={view} rating={rating} url={new URL(c.req.url)}
      counts={{ total: counts?.total ?? 0, unread: counts?.unread ?? 0, failed: counts?.failed ?? 0 }} />);
});

ownerRoutes.get('/app/feedback/:id', async (c) => {
  const auth = requireAuth(c);
  const { f, b } = await feedbackOr404(c, auth, c.req.param('id'));
  if (!f.read_at && !auth.isAdmin) {
    f.read_at = nowIso();
    await run(c.env.DB, 'UPDATE feedback SET read_at = ? WHERE id = ? AND read_at IS NULL', f.read_at, f.id);
  }
  return page(c, auth, { title: 'Feedback', nav: 'feedback', activeBusinessId: b.id, crumbs: businessCrumbs(auth, b, `Message from ${f.name || 'a customer'}`), head: <BrandStyles nonce={c.get('nonce')} items={[b]} /> },
    <FeedbackDetail auth={auth} f={f} b={b} />);
});

for (const action of ['read', 'unread'] as const) {
  ownerRoutes.post(`/app/feedback/:id/${action}`, async (c) => {
    const auth = requireAuth(c);
    verifyCsrf(auth, (await c.req.parseBody()).csrf_token);
    const { f, b } = await feedbackOr404(c, auth, c.req.param('id'));
    await run(c.env.DB, 'UPDATE feedback SET read_at = ? WHERE id = ?', action === 'read' ? (f.read_at || nowIso()) : null, f.id);
    return c.redirect(`/app/businesses/${b.id}/feedback?notice=marked_${action}`, 303);
  });
}

ownerRoutes.post('/app/feedback/:id/retry', async (c) => {
  const auth = requireAuth(c);
  verifyCsrf(auth, (await c.req.parseBody()).csrf_token);
  const { f } = await feedbackOr404(c, auth, c.req.param('id'));
  if (f.email_status === 'sent') throw new HttpError(409, 'The owner was already notified about this feedback.');
  const result = await deliverNotification(c.env, f.id, { manual: true, baseUrl: c.get('settings').publicBaseUrl });
  return c.redirect(`/app/feedback/${f.id}?notice=${result === null ? 'retry_busy' : 'retried'}`, 303);
});

// ---------------------------------------------------------------- QR

ownerRoutes.get('/app/businesses/:id/qr', async (c) => {
  const auth = requireAuth(c);
  const b = await ensureBusinessAccess(c, auth, Number(c.req.param('id')));
  const s = c.get('settings');
  return page(c, auth, { title: `QR code · ${b.name}`, nav: 'qr', activeBusinessId: b.id, crumbs: auth.isAdmin ? crumb([['QR codes', '/admin/qr'], [b.name]]) : crumb([[b.name, '/app'], ['QR code']]) },
    <QrPage auth={auth} b={b} url={reviewUrl(c, b)} localOrigin={isLocalOrigin(s.publicBaseUrl)} />);
});

function download(body: BodyInit, type: string, filename: string, inline: boolean): Response {
  return new Response(body, {
    headers: {
      'Content-Type': type,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${filename}"`,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

ownerRoutes.get('/app/businesses/:id/:file{qr\\.png|qr\\.svg|card\\.svg|card\\.pdf|sheet\\.pdf}', async (c) => {
  const auth = requireAuth(c);
  const b = await ensureBusinessAccess(c, auth, Number(c.req.param('id')));
  const url = reviewUrl(c, b);
  const dl = c.req.query('download') === '1';
  const card = { name: b.name, accent: b.accent, url };
  switch (c.req.param('file')) {
    case 'qr.png': return download(await qrPng(url), 'image/png', `${b.slug}-qr.png`, !dl);
    case 'qr.svg': return download(qrSvg(url), 'image/svg+xml; charset=utf-8', `${b.slug}-qr.svg`, !dl);
    case 'card.svg': return download(cardSvg(card), 'image/svg+xml; charset=utf-8', `${b.slug}-review-card.svg`, !dl);
    case 'card.pdf': return download(await cardPdf(card), 'application/pdf', `${b.slug}-review-card.pdf`, false);
    default: return download(await sheetPdf(card), 'application/pdf', `${b.slug}-review-cards-a4.pdf`, false);
  }
});
