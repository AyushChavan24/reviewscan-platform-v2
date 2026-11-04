/** Reusable UI components (server-rendered with hono/jsx; all text is escaped). */
import type { Child, FC } from 'hono/jsx';
import { raw } from 'hono/html';
import type { Business, Feedback } from '../types';
import { textOn } from '../lib/qr';
import { safeHex } from '../lib/validate';

// Bump whenever a cacheable static asset changes. Production serves assets for 30 days.
export const ASSET_V = '3.1.0';

export const Icon: FC<{ name: string; size?: number; cls?: string; label?: string }> = ({ name, size = 18, cls = '', label }) => (
  <svg class={`icon ${cls}`} width={size} height={size} aria-hidden={label ? undefined : 'true'} role={label ? 'img' : undefined} aria-label={label} focusable="false">
    <use href={`/static/icons.svg?v=${ASSET_V}#${name}`} />
  </svg>
);

export const Stars: FC<{ n: number; size?: number }> = ({ n, size = 15 }) => (
  <span class="stars" role="img" aria-label={`${n} out of 5 stars`}>
    {[1, 2, 3, 4, 5].map((i) => <Icon name="star" size={size} cls={i <= n ? 'on' : 'off'} />)}
  </span>
);

export const EmailBadge: FC<{ f: Pick<Feedback, 'email_status' | 'email_error'> }> = ({ f }) => {
  const map = {
    sent: ['badge-success', 'Email sent'],
    failed: ['badge-error', 'Email failed'],
    sending: ['badge-info', 'Sending'],
    pending: ['badge-warning', 'Email pending'],
  } as const;
  const [cls, label] = map[f.email_status] ?? map.pending;
  return <span class={`badge ${cls}`} title={f.email_error || undefined}>{label}</span>;
};

export const StatusBadge: FC<{ active: number | boolean }> = ({ active }) =>
  active ? <span class="badge badge-success">Active</span> : <span class="badge">Inactive</span>;

export const Monogram: FC<{ b: Pick<Business, 'id' | 'name' | 'logo_url'>; size?: '' | 'sm' | 'lg' }> = ({ b, size = '' }) => {
  const letter = ([...b.name.trim()][0] || 'R').toUpperCase();
  return (
    <span class={`monogram ${size} brand-${b.id}`} aria-hidden="true">
      {b.logo_url ? <img src={b.logo_url} alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback={letter} /> : letter}
    </span>
  );
};

/** Per-business colour variables, delivered in a nonce'd <style> (CSP-safe). */
export const BrandStyles: FC<{ nonce: string; items: (Pick<Business, 'id' | 'accent'> | null | undefined)[] }> = ({ nonce, items }) => {
  const seen = new Set<number>();
  const css = items
    .filter((b): b is Pick<Business, 'id' | 'accent'> => Boolean(b) && !seen.has(b!.id) && Boolean(seen.add(b!.id)))
    .map((b) => {
      const hex = safeHex(b.accent);
      return `.brand-${b.id}{--brand:${hex};--on-brand:${textOn(hex)}}`;
    })
    .join('');
  return css ? <style nonce={nonce}>{raw(css)}</style> : null;
};

export const Empty: FC<{ icon: string; title: string; text: string; href?: string; action?: string; actionIcon?: string }> = (p) => (
  <div class="empty">
    <span class="art"><Icon name={p.icon} size={26} /></span>
    <h3>{p.title}</h3>
    <p>{p.text}</p>
    {p.href && p.action ? <a class="btn btn-primary" href={p.href}><Icon name={p.actionIcon || 'plus'} />{p.action}</a> : null}
  </div>
);

export const Csrf: FC<{ token: string }> = ({ token }) => <input type="hidden" name="csrf_token" value={token} />;

export const FieldError: FC<{ errors?: Record<string, string>; name: string }> = ({ errors, name }) =>
  errors?.[name] ? <p class="field-error" id={`${name}-error`}><Icon name="circle-alert" size={15} /><span>{errors[name]}</span></p> : null;

export const invalid = (errors: Record<string, string> | undefined, name: string) =>
  errors?.[name] ? { 'aria-invalid': 'true', 'aria-describedby': `${name}-error` } : {};

export const Alert: FC<{ kind: 'success' | 'error' | 'warning' | 'info'; icon?: string; children?: Child; dismiss?: boolean }> = ({ kind, icon, children, dismiss }) => (
  <div class={`alert alert-${kind}`} role={kind === 'error' ? 'alert' : 'status'} data-autodismiss={dismiss ? '' : undefined}>
    <Icon name={icon || { success: 'circle-check', error: 'circle-alert', warning: 'triangle-alert', info: 'info' }[kind]} />
    <span>{children}</span>
  </div>
);

export function utcDate(ts: string): Date {
  return new Date(`${ts.replace(' ', 'T')}Z`);
}

export function fmt(ts: string | null | undefined, withTime = true): string {
  if (!ts) return '—';
  const d = utcDate(ts);
  const opts: Intl.DateTimeFormatOptions = withTime
    ? { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false }
    : { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' };
  return d.toLocaleString('en-GB', opts) + (withTime ? ' UTC' : '');
}

export function ago(ts: string | null | undefined): string {
  if (!ts) return '—';
  const s = Math.floor((Date.now() - utcDate(ts).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  if (d < 7) return `${d} day${d === 1 ? '' : 's'} ago`;
  return fmt(ts, false);
}

/** <time> rendered in UTC; app.js converts it to the viewer's local time. */
export const Time: FC<{ ts: string | null | undefined; relative?: boolean; withTime?: boolean }> = ({ ts, relative, withTime = true }) =>
  ts ? (
    <time datetime={`${ts.replace(' ', 'T')}Z`} data-local={relative ? 'relative' : withTime ? 'datetime' : 'date'} title={fmt(ts)}>
      {relative ? ago(ts) : fmt(ts, withTime)}
    </time>
  ) : <span>—</span>;

export interface PageInfo { total: number; page: number; perPage: number; pages: number }

export const Pager: FC<{ page: PageInfo; href: (p: number) => string; noun: string }> = ({ page, href, noun }) => {
  if (!page.total) return null;
  const firstIdx = (page.page - 1) * page.perPage + 1;
  const lastIdx = Math.min(page.total, page.page * page.perPage);
  return (
    <nav class="pager" aria-label="Pagination">
      <span>Showing <b class="num">{firstIdx}–{lastIdx}</b> of <b class="num">{page.total}</b> {noun}</span>
      {page.pages > 1 ? (
        <div class="row">
          {page.page > 1
            ? <a class="btn btn-secondary btn-sm" href={href(page.page - 1)}><Icon name="chevron-left" />Previous</a>
            : <span class="btn btn-secondary btn-sm" aria-disabled="true"><Icon name="chevron-left" />Previous</span>}
          <span class="num">Page {page.page} of {page.pages}</span>
          {page.page < page.pages
            ? <a class="btn btn-secondary btn-sm" href={href(page.page + 1)}>Next<Icon name="chevron-right" /></a>
            : <span class="btn btn-secondary btn-sm" aria-disabled="true">Next<Icon name="chevron-right" /></span>}
        </div>
      ) : null}
    </nav>
  );
};

/** Build a URL keeping current query parameters with overrides. */
export function withQuery(current: URL, changes: Record<string, string | number | null | undefined>): string {
  const params = new URLSearchParams(current.search);
  params.delete('notice');
  for (const [k, v] of Object.entries(changes)) {
    if (v === null || v === undefined || v === '' || v === 0) params.delete(k);
    else params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${current.pathname}?${qs}` : current.pathname;
}

export const NOTICES: Record<string, string> = {
  created: 'Business created. Share its review link or download the QR card below.',
  saved: 'Changes saved.',
  activated: 'Business activated. Its review page is live.',
  deactivated: 'Business deactivated. Its review page now shows as paused.',
  suggestions: 'Review suggestions saved.',
  suggestions_reset: 'Suggestions reset to the industry defaults.',
  owner_added: 'Owner access granted.',
  owner_removed: 'Owner access removed.',
  retried: 'Email retry finished. The status below shows the result.',
  retry_busy: 'An email for this feedback is already being sent.',
  deleted: 'Deleted.',
  password: 'Password updated.',
  marked_read: 'Marked as read.',
  marked_unread: 'Marked as unread.',
  welcome: 'Welcome to ReviewScan. Start by adding your first business.',
};
