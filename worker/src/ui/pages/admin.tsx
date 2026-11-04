/** Administrator screens. */
import type { FC } from 'hono/jsx';
import type { AuditEntry, Auth, Business, Feedback, User } from '../../types';
import type { BusinessValues } from '../../lib/businesses';
import { HEALTHCARE_BUSINESS_TYPES, INDUSTRIES, type Suggestion } from '../../lib/suggestions';
import { safeHex } from '../../lib/validate';
import { textOn } from '../../lib/qr';
import { Alert, Csrf, Empty, FieldError, Icon, Monogram, Pager, type PageInfo, StatusBadge, Time, invalid, ago } from '../components';
import { FeedbackRow } from './shared';

// ---------------------------------------------------------------- dashboard

export interface DashboardData {
  metrics: { businesses: number; active: number; inactive: number; feedback: number; week: number; pending: number; failed: number };
  attention: { failed: number; noGoogle: number; noOwnerEmail: number; inactive: number; emailConfigured: boolean; localOrigin: boolean; origin: string };
  recentFeedback: Feedback[];
  recentBusinesses: (Business & { feedback_count: number })[];
  activity: AuditEntry[];
}

const Metric: FC<{ href: string; label: string; value: number; sub: string; icon: string; tone?: string; alert?: string }> = (p) => (
  <a class={`metric${p.alert ? ` ${p.alert}` : ''}`} href={p.href}>
    <span class="metric-top"><span class="label">{p.label}</span><span class={`tile ${p.tone || ''}`}><Icon name={p.icon} /></span></span>
    <span class="value">{p.value}</span>
    <span class="sub">{p.sub}</span>
  </a>
);

export const Dashboard: FC<{ auth: Auth; d: DashboardData }> = ({ auth, d }) => {
  const m = d.metrics;
  const a = d.attention;
  const first = (auth.user.name || '').split(' ')[0];
  const items = [
    a.failed ? { href: '/admin/feedback?status=failed', tone: 'red', icon: 'mail-x', title: `${a.failed} email${a.failed === 1 ? '' : 's'} failed`, text: 'Owners were not notified. Open them to retry.' } : null,
    !a.emailConfigured ? { href: '/admin/feedback?status=pending', tone: 'amber', icon: 'mail', title: 'Email alerts are off', text: 'Feedback is saved, but owners aren’t emailed until email delivery is configured.' } : null,
    a.noGoogle ? { href: '/admin/businesses?filter=no-google', tone: 'amber', icon: 'link', title: `${a.noGoogle} business${a.noGoogle === 1 ? '' : 'es'} without a Google link`, text: 'Customers can only send private feedback until one is added.' } : null,
    a.noOwnerEmail ? { href: '/admin/businesses?filter=no-email', tone: 'violet', icon: 'user-round', title: `${a.noOwnerEmail} without an owner email`, text: 'Feedback is saved but nobody is notified.' } : null,
    a.localOrigin ? { href: '/admin/qr', tone: 'amber', icon: 'qr-code', title: 'QR codes point to a local address', text: `Codes open ${a.origin}. Set PUBLIC_BASE_URL before printing.` } : null,
  ].filter(Boolean) as { href: string; tone: string; icon: string; title: string; text: string }[];
  return (
    <>
      <div class="page-head">
        <div><h1>{first && first !== 'Administrator' ? `Good to see you, ${first}` : 'Dashboard'}</h1><p>Review pages, QR codes and private feedback across every business you manage.</p></div>
        <div class="actions">
          <a class="btn btn-secondary" href="/admin/qr"><Icon name="qr-code" />QR codes</a>
          <a class="btn btn-primary" href="/admin/businesses/new"><Icon name="plus" />Add business</a>
        </div>
      </div>
      <section class="metrics" aria-label="Key numbers">
        <Metric href="/admin/businesses" label="Businesses" value={m.businesses} sub={`${m.active} active, ${m.inactive} inactive`} icon="building-2" />
        <Metric href="/admin/feedback" label="Private feedback" value={m.feedback} sub={`${m.week} in the last 7 days`} icon="message-square-text" tone="green" />
        <Metric href="/admin/feedback?status=pending" label="Emails pending" value={m.pending} sub="Waiting to be sent" icon="hourglass" tone="amber" alert={m.pending ? 'alert-amber' : ''} />
        <Metric href="/admin/feedback?status=failed" label="Emails failed" value={m.failed} sub="Need a retry" icon="mail-x" tone="red" alert={m.failed ? 'alert-red' : ''} />
      </section>
      <div class="grid-main">
        <section class="card">
          <div class="card-head"><div><h2>Latest private feedback</h2><p>Newest messages from customers, across all businesses</p></div><a class="btn btn-ghost btn-sm" href="/admin/feedback">View all<Icon name="arrow-right" /></a></div>
          {d.recentFeedback.length
            ? <ul class="list">{d.recentFeedback.map((f) => <li><FeedbackRow f={f} showBusiness /></li>)}</ul>
            : <Empty icon="inbox" title="No private feedback yet" text="When a customer writes privately from a review page, it appears here and the owner is emailed." />}
        </section>
        <div class="stack-lg">
          <section class="card">
            <div class="card-head"><div><h2>Needs attention</h2><p>Things that stop owners hearing from customers</p></div></div>
            {items.length
              ? <div class="attention">{items.map((i) => (
                <a href={i.href}><span class={`dot ${i.tone}`}><Icon name={i.icon} /></span><span class="txt"><strong>{i.title}</strong><span>{i.text}</span></span><Icon name="chevron-right" cls="go" /></a>
              ))}</div>
              : <p class="all-clear"><Icon name="circle-check" />Everything is set up correctly.</p>}
          </section>
          <section class="card">
            <div class="card-head"><div><h2>Recently added</h2><p>Newest review pages</p></div><a class="btn btn-ghost btn-sm" href="/admin/businesses">All</a></div>
            {d.recentBusinesses.length ? (
              <ul class="list">{d.recentBusinesses.map((b) => (
                <li class="item">
                  <Monogram b={b} />
                  <span class="body"><a class="title" href={`/admin/businesses/${b.id}`}>{b.name}</a><span class="excerpt">{b.feedback_count} message{b.feedback_count === 1 ? '' : 's'}, added {ago(b.created_at)}</span></span>
                  <StatusBadge active={b.active} />
                </li>
              ))}</ul>
            ) : <Empty icon="building-2" title="Add your first business" text="Create a review page, connect its Google link and print the QR card." href="/admin/businesses/new" action="Add business" />}
          </section>
          <section class="card">
            <div class="card-head"><div><h2>Recent activity</h2></div><a class="btn btn-ghost btn-sm" href="/admin/audit">Log</a></div>
            {d.activity.length ? (
              <ul class="list">{d.activity.map((e) => (
                <li class="item"><span class="avatar sm soft">{(e.actor_email[0] || 's').toUpperCase()}</span><span class="body"><span class="title">{actionLabel(e.action)}</span><span class="excerpt">{e.detail || e.actor_email}</span></span><span class="meta"><Time ts={e.created_at} relative /></span></li>
              ))}</ul>
            ) : <p class="card-body muted">No changes recorded yet.</p>}
          </section>
        </div>
      </div>
    </>
  );
};

export const actionLabel = (action: string) => {
  const map: Record<string, string> = {
    'admin.setup': 'Administrator created', 'business.created': 'Business created', 'business.updated': 'Business updated',
    'business.activated': 'Business activated', 'business.deactivated': 'Business deactivated', 'business.deleted': 'Business deleted',
    'suggestions.updated': 'Suggestions updated', 'suggestions.reset': 'Suggestions reset', 'owner.granted': 'Owner access granted',
    'owner.revoked': 'Owner access removed', 'owner.password_reset': 'Owner password reset', 'account.password_changed': 'Password changed',
    'feedback.deleted': 'Feedback deleted', 'import.v2': 'Data imported',
  };
  return map[action] ?? action.replace(/[._]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
};

// ---------------------------------------------------------------- business list

export const BusinessList: FC<{ items: (Business & { feedback_count: number; unread_count: number; failed_count: number })[]; page: PageInfo; q: string; status: string; filter: string; counts: { all: number; active: number; inactive: number }; url: URL; csrf: string; base: string }> = (p) => {
  const href = (changes: Record<string, string | number | null>) => {
    const params = new URLSearchParams(p.url.search);
    params.delete('notice');
    for (const [k, v] of Object.entries(changes)) v === null || v === '' ? params.delete(k) : params.set(k, String(v));
    const s = params.toString();
    return s ? `/admin/businesses?${s}` : '/admin/businesses';
  };
  return (
    <>
      <div class="page-head">
        <div><h1>Businesses</h1><p>Each business has its own review page, QR code, suggestions and private inbox.</p></div>
        <div class="actions"><a class="btn btn-primary" href="/admin/businesses/new"><Icon name="plus" />Add business</a></div>
      </div>
      <section class="card">
        <form class="toolbar" method="get" role="search">
          <div class="searchbox"><Icon name="search" /><label class="sr-only" for="q">Search by name, address or owner email</label>
            <input class="input" id="q" type="search" name="q" value={p.q} placeholder="Name, address or owner email" maxlength={80} /></div>
          {p.status !== 'all' ? <input type="hidden" name="status" value={p.status} /> : null}
          <nav class="tabs" aria-label="Filter by status">
            {([['all', 'All', p.counts.all], ['active', 'Active', p.counts.active], ['inactive', 'Inactive', p.counts.inactive]] as const).map(([k, label, n]) => (
              <a href={href({ status: k === 'all' ? null : k, page: null })} aria-current={p.status === k ? 'true' : undefined}>{label}<span class="num">{n}</span></a>
            ))}
          </nav>
          <button class="btn btn-secondary btn-sm" type="submit"><Icon name="search" />Search</button>
          {p.q || p.filter ? <a class="btn btn-ghost btn-sm" href={href({ q: null, filter: null, page: null })}><Icon name="x" />Clear</a> : null}
        </form>
        {p.filter ? <div class="card-body"><Alert kind="info">Showing businesses {p.filter === 'no-google' ? 'without a Google review link' : 'without an owner email'}.</Alert></div> : null}
        {p.items.length ? (
          <>
            <div class="table-wrap">
              <table class="table cards">
                <thead><tr><th scope="col">Business</th><th scope="col">Status</th><th scope="col">Owner email</th><th scope="col">Google link</th><th scope="col">Feedback</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {p.items.map((b) => (
                    <tr>
                      <td class="primary"><div class="biz"><Monogram b={b} /><div class="truncate"><a class="biz-name truncate" href={`/admin/businesses/${b.id}`}>{b.name}</a><span class="biz-sub truncate">/r/{b.slug}</span></div></div></td>
                      <td data-label="Status"><StatusBadge active={b.active} /></td>
                      <td data-label="Owner email"><span class="truncate">{b.owner_email || <span class="muted">Not set</span>}</span></td>
                      <td data-label="Google link">{b.google_review_url ? <span class="badge badge-success plain"><Icon name="check" size={12} />Connected</span> : <span class="badge badge-warning plain">Missing</span>}</td>
                      <td data-label="Feedback"><span class="row"><a class="num" href={`/app/businesses/${b.id}/feedback`}>{b.feedback_count}</a>{b.failed_count ? <span class="badge badge-error plain">{b.failed_count} failed</span> : null}</span></td>
                      <td class="actions-cell"><div class="row">
                        <a class="btn btn-ghost btn-icon btn-sm" href={`/r/${b.slug}`} target="_blank" rel="noopener" title="Open review page"><Icon name="external-link" /><span class="sr-only">Open review page for {b.name}</span></a>
                        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-copy={`${p.base}/r/${b.slug}`} title="Copy review link"><Icon name="copy" /><span class="sr-only">Copy review link for {b.name}</span></button>
                        <a class="btn btn-ghost btn-icon btn-sm" href={`/app/businesses/${b.id}/qr`} title="QR code"><Icon name="qr-code" /><span class="sr-only">QR code for {b.name}</span></a>
                        <a class="btn btn-ghost btn-icon btn-sm" href={`/admin/businesses/${b.id}/edit`} title="Edit"><Icon name="pencil" /><span class="sr-only">Edit {b.name}</span></a>
                        <form method="post" action={`/admin/businesses/${b.id}/status`} data-confirm={b.active ? `Deactivate ${b.name}? Its review page and QR code stop working until you activate it again.` : undefined} data-confirm-label="Deactivate">
                          <Csrf token={p.csrf} /><input type="hidden" name="active" value={b.active ? '0' : '1'} /><input type="hidden" name="next" value={p.url.pathname + p.url.search} />
                          <button class="btn btn-ghost btn-icon btn-sm" type="submit" title={b.active ? 'Deactivate' : 'Activate'}><Icon name="power" /><span class="sr-only">{b.active ? 'Deactivate' : 'Activate'} {b.name}</span></button>
                        </form>
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={p.page} href={(n) => href({ page: n })} noun="businesses" />
          </>
        ) : p.q || p.status !== 'all' || p.filter
          ? <Empty icon="search" title="No businesses match" text="Try a different name, or clear the filters." href={href({ q: null, status: null, filter: null, page: null })} action="Clear filters" actionIcon="x" />
          : <Empty icon="building-2" title="Add your first business" text="Create a review page, connect its Google review link and print the QR card in a couple of minutes." href="/admin/businesses/new" action="Add business" />}
      </section>
    </>
  );
};

// ---------------------------------------------------------------- business form

const SWATCHES = ['#5036F5', '#0F766E', '#BE185D', '#B45309', '#1D4ED8', '#15803D', '#B91C1C', '#17152D'];

export const BusinessForm: FC<{ csrf: string; business?: Business; values: Partial<BusinessValues>; errors: Record<string, string> }> = ({ csrf, business, values, errors }) => {
  const v = values;
  const accent = safeHex(v.accent, '#5036F5');
  const action = business ? `/admin/businesses/${business.id}/edit` : '/admin/businesses/new';
  const err = (n: string) => <FieldError errors={errors} name={n} />;
  return (
    <>
      <div class="page-head">
        <div><h1>{business ? 'Edit business' : 'Add a business'}</h1><p>{business ? 'Changes go live on the review page immediately. The QR code stays the same.' : 'Only the name and page address are required. Everything else can be added later.'}</p></div>
      </div>
      {Object.keys(errors).length ? <Alert kind="error"><strong>Some details need attention.</strong> Fix the highlighted fields below.</Alert> : null}
      <div class="grid-main">
        <form class="card" method="post" action={action} novalidate data-dirty-guard data-busy id="business-form">
          <Csrf token={csrf} />
          <div class="card-body">
            <section class="section">
              <div class="intro"><h2><Icon name="building-2" />Basics</h2><p>How the business appears to customers.</p></div>
              <div class="form-grid">
                <div class="field full"><label for="name">Business name</label>
                  <input class="input" id="name" name="name" required maxlength={120} value={v.name || ''} placeholder="MakeIt Digital Media" autocomplete="off" {...invalid(errors, 'name')} />{err('name')}</div>
                <div class="field full"><label for="slug">Review page address</label>
                  <div class="input-group"><span class="addon">/r/</span>
                    <input class="input" id="slug" name="slug" required maxlength={80} value={v.slug || ''} placeholder="makeit-digital-media" spellcheck={false} autocomplete="off"
                      readonly={Boolean(business)} data-slug-input={business ? undefined : ''} aria-describedby={business ? 'slug-hint' : 'slug-hint slug-status'} {...invalid(errors, 'slug')} /></div>
                  <p class="hint" id="slug-hint">{business ? 'Permanent, because it is printed inside the QR code.' : 'Suggested from the name. Lowercase letters, numbers and hyphens. It can’t change after printing.'}</p>
                  {business ? null : <p class="slug-status" id="slug-status" aria-live="polite"></p>}{err('slug')}</div>
                <div class="field"><label for="industry">Industry</label>
                  <select class="select" id="industry" name="industry" {...invalid(errors, 'industry')}>{Object.entries(INDUSTRIES).map(([k, label]) => <option value={k} selected={(v.industry || 'general') === k}>{label}</option>)}</select>
                  <p class="hint">{business ? 'Used if you reset suggestions.' : 'Picks a starting set of review suggestions.'}</p>{err('industry')}</div>
                <div class="field" id="business-type-field" hidden={v.industry !== 'healthcare'}><label for="business_type">Business type</label>
                  <select class="select" id="business_type" name="business_type" required={v.industry === 'healthcare'} disabled={v.industry !== 'healthcare'} {...invalid(errors, 'business_type')}>
                    {Object.entries(HEALTHCARE_BUSINESS_TYPES).map(([k, label]) => <option value={k} selected={(v.business_type || 'skin_hair_clinic') === k}>{label}</option>)}
                  </select>
                  <p class="hint">Used to give the AI safe business context. It does not add medical claims.</p>{err('business_type')}</div>
                <div class="field"><label for="location">Location <span class="optional">(optional)</span></label>
                  <input class="input" id="location" name="location" maxlength={120} value={v.location || ''} placeholder="Pune, Maharashtra" /></div>
              </div>
            </section>
            <section class="section">
              <div class="intro"><h2><Icon name="star" />Google reviews</h2><p>Where customers are sent to post a public review.</p></div>
              <div class="form-grid">
                <div class="field full"><label for="google_review_url">Google review link</label>
                  <input class="input" id="google_review_url" name="google_review_url" type="url" inputmode="url" maxlength={900} value={v.google_review_url || ''} placeholder="https://g.page/r/…/review" spellcheck={false} aria-describedby="g-hint" {...invalid(errors, 'google_review_url')} />
                  <p class="hint" id="g-hint">In Google Business Profile choose <strong>Ask for reviews</strong> and copy the link. Without it, customers can only write privately.</p>{err('google_review_url')}</div>
                <div class="field full"><label for="website">Website <span class="optional">(optional)</span></label>
                  <input class="input" id="website" name="website" type="url" inputmode="url" maxlength={500} value={v.website || ''} placeholder="https://example.com" spellcheck={false} {...invalid(errors, 'website')} />{err('website')}</div>
              </div>
            </section>
            <section class="section">
              <div class="intro"><h2><Icon name="mail" />Notifications</h2><p>Who is emailed when a customer writes privately.</p></div>
              <div class="field"><label for="owner_email">Owner notification email</label>
                <input class="input" id="owner_email" name="owner_email" type="email" maxlength={254} value={v.owner_email || ''} placeholder="owner@example.com" autocomplete="off" {...invalid(errors, 'owner_email')} />
                <p class="hint">Feedback is always saved in ReviewScan, even when this is empty or email fails.</p>{err('owner_email')}</div>
            </section>
            <section class="section">
              <div class="intro"><h2><Icon name="palette" />Branding</h2><p>Shown on the review page and the printed card.</p></div>
              <div class="form-grid">
                <div class="field full"><label for="logo_url">Logo image URL <span class="optional">(optional)</span></label>
                  <input class="input" id="logo_url" name="logo_url" type="url" inputmode="url" maxlength={500} value={v.logo_url || ''} placeholder="https://example.com/logo.png" spellcheck={false} {...invalid(errors, 'logo_url')} />
                  <p class="hint">A square image over https works best. Leave empty to show the first letter.</p>
                  <p class="field-error" id="logo-load-error" hidden><Icon name="circle-alert" size={15} /><span>This image couldn't be loaded. Check the address.</span></p>{err('logo_url')}</div>
                <div class="field full"><span class="label" id="accent-label">Brand colour</span>
                  <div class="row">
                    <div class="color-field"><input type="color" id="accent-picker" value={accent} aria-label="Pick brand colour" />
                      <input class="input" id="accent" name="accent" maxlength={7} value={accent} spellcheck={false} aria-labelledby="accent-label" {...invalid(errors, 'accent')} /></div>
                    <div class="swatches" role="group" aria-label="Suggested colours">{SWATCHES.map((s) => <button type="button" data-swatch={s} class={`sw-${s.slice(1)}`} aria-label={`Use ${s}`}></button>)}</div>
                  </div>{err('accent')}</div>
                <div class="field full"><label for="welcome_message">Welcome question <span class="optional">(optional)</span></label>
                  <input class="input" id="welcome_message" name="welcome_message" maxlength={200} value={v.welcome_message || ''} placeholder="How was your visit today?" />
                  <p class="hint">Replaces “How was your experience?” at the top of the review page.</p>{err('welcome_message')}</div>
              </div>
            </section>
            <section class="section">
              <div class="intro"><h2><Icon name="power" />Status</h2><p>Inactive pages stop accepting reviews and feedback.</p></div>
              <div class="field"><label for="monthly_ai_allowance">Monthly AI draft allowance</label><input class="input" id="monthly_ai_allowance" name="monthly_ai_allowance" type="number" min="0" max="10000" step="1" value={v.monthly_ai_allowance ?? 150} {...invalid(errors, 'monthly_ai_allowance')} /><p class="hint">Default 150. Set to 0 to disable AI while keeping manual review writing available.</p>{err('monthly_ai_allowance')}</div>
              <label class="switch"><input type="checkbox" name="active" checked={v.active !== false} /><span class="track"></span><span>Review page is active</span></label>
            </section>
            <div class="form-bar">
              <span class="dirty" data-dirty-note hidden><Icon name="circle-dot" size={14} />Unsaved changes</span>
              <a class="btn btn-secondary" href={business ? `/admin/businesses/${business.id}` : '/admin/businesses'}>Cancel</a>
              <button class="btn btn-primary" type="submit"><span>{business ? 'Save changes' : 'Create business'}</span></button>
            </div>
          </div>
        </form>
        <aside aria-label="Live preview">
          <div class="phone" id="preview" data-brand={accent}>
            <div class="phone-screen">
              <div class="phone-hero">
                <span class="monogram" id="preview-mono">{([...(v.name || 'B')][0] || 'B').toUpperCase()}</span>
                <strong id="preview-name">{v.name || 'Business name'}</strong>
                <small id="preview-location">{v.location || ''}</small>
              </div>
              <div class="phone-sheet">
                <b id="preview-welcome">{v.welcome_message || 'How was your experience?'}</b>
                <span class="phone-stars" aria-hidden="true">{[1, 2, 3, 4, 5].map(() => <Icon name="star" />)}</span>
                <span class="muted">Tap a star to rate your visit</span>
              </div>
            </div>
          </div>
          <p class="phone-cap">Live preview of the customer page</p>
        </aside>
      </div>
    </>
  );
};

export const swatchCss = () => SWATCHES.map((s) => `.sw-${s.slice(1)}{--sw:${s}}`).join('') + `.phone{--brand:#5036F5;--on-brand:${textOn('#5036F5')}}`;

// ---------------------------------------------------------------- business detail

export const BusinessDetail: FC<{ csrf: string; b: Business; url: string; counts: { total: number; unread: number; failed: number }; owners: User[]; recent: Feedback[]; suggestions: Suggestion[]; aiUsage: { used: number; successful: number; failed: number }; errors: Record<string, string>; ownerForm?: { email: string; name: string } }> = (p) => {
  const b = p.b;
  return (
    <>
      <div class="page-head">
        <div class="title-row">
          <Monogram b={b} size="lg" />
          <div>
            <div class="title-row"><h1>{b.name}</h1><StatusBadge active={b.active} /></div>
            <p>{INDUSTRIES[b.industry] || 'General'}{b.location ? `, ${b.location}` : ''}. Added <Time ts={b.created_at} withTime={false} />.</p>
          </div>
        </div>
        <div class="actions">
          <a class="btn btn-secondary" href={`/r/${b.slug}`} target="_blank" rel="noopener"><Icon name="external-link" />Open review page</a>
          <a class="btn btn-primary" href={`/admin/businesses/${b.id}/edit`}><Icon name="pencil" />Edit</a>
        </div>
      </div>
      {!b.google_review_url ? <Alert kind="warning"><strong>No Google review link yet.</strong> Customers can send private feedback but can't be sent to Google. <a href={`/admin/businesses/${b.id}/edit#google_review_url`}>Add the link</a>.</Alert> : null}
      {!b.owner_email ? <Alert kind="info" icon="mail">No owner notification email is set, so feedback is saved without an email alert. <a href={`/admin/businesses/${b.id}/edit#owner_email`}>Add one</a>.</Alert> : null}
      <section class="metrics" aria-label="Feedback summary">
        <a class="metric" href={`/app/businesses/${b.id}/feedback`}><span class="metric-top"><span class="label">Private feedback</span><span class="tile green"><Icon name="message-square-text" /></span></span><span class="value">{p.counts.total}</span><span class="sub">All time</span></a>
        <a class="metric" href={`/app/businesses/${b.id}/feedback?view=unread`}><span class="metric-top"><span class="label">Unread by owner</span><span class="tile"><Icon name="mail-open" /></span></span><span class="value">{p.counts.unread}</span><span class="sub">Not opened yet</span></a>
        <a class={`metric${p.counts.failed ? ' alert-red' : ''}`} href={`/app/businesses/${b.id}/feedback?view=failed`}><span class="metric-top"><span class="label">Email failed</span><span class="tile red"><Icon name="mail-x" /></span></span><span class="value">{p.counts.failed}</span><span class="sub">Owner not notified</span></a>
        <a class="metric" href={`/admin/businesses/${b.id}/suggestions`}><span class="metric-top"><span class="label">Suggestions</span><span class="tile grey"><Icon name="sparkles" /></span></span><span class="value">{p.suggestions.length}</span><span class="sub">Review ideas offered</span></a>
        <div class="metric"><span class="metric-top"><span class="label">AI drafts this month</span><span class="tile grey"><Icon name="sparkles" /></span></span><span class="value">{p.aiUsage.used} / {b.monthly_ai_allowance}</span><span class="sub">{p.aiUsage.successful} successful · {p.aiUsage.failed} failed</span></div>
      </section>
      <div class="grid-main">
        <div class="stack-lg">
          <section class="card">
            <div class="card-head"><div><h2>Latest feedback</h2><p>Private messages for this business</p></div><a class="btn btn-ghost btn-sm" href={`/app/businesses/${b.id}/feedback`}>Inbox<Icon name="arrow-right" /></a></div>
            {p.recent.length ? <ul class="list">{p.recent.map((f) => <li><FeedbackRow f={f} /></li>)}</ul> : <Empty icon="inbox" title="No feedback yet" text="Messages from customers who write privately will show up here." />}
          </section>
          <section class="card">
            <div class="card-head"><h2>Details</h2><a class="btn btn-ghost btn-sm" href={`/admin/businesses/${b.id}/edit`}><Icon name="pencil" />Edit</a></div>
            <div class="card-body">
              <dl class="dl">
                <dt>Review page</dt><dd><a href={p.url} target="_blank" rel="noopener">{p.url}</a></dd>
                <dt>Google review link</dt><dd>{b.google_review_url ? <a href={b.google_review_url} target="_blank" rel="noopener noreferrer">{b.google_review_url}</a> : <span class="muted">Not set</span>}</dd>
                <dt>Website</dt><dd>{b.website ? <a href={b.website} target="_blank" rel="noopener noreferrer">{b.website}</a> : <span class="muted">Not set</span>}</dd>
                <dt>Owner email</dt><dd>{b.owner_email || <span class="muted">Not set</span>}</dd>
                <dt>Brand colour</dt><dd><span class="row"><span class={`monogram sm brand-${b.id}`} aria-hidden="true"></span><span class="num">{b.accent}</span></span></dd>
                <dt>Last updated</dt><dd><Time ts={b.updated_at} /></dd>
              </dl>
            </div>
          </section>
          <section class="card" id="owners">
            <div class="card-head"><div><h2>Owner access</h2><p>Owners see this business's inbox and QR code, nothing else.</p></div></div>
            {p.owners.length ? (
              <ul class="list">{p.owners.map((u) => (
                <li class="item">
                  <span class="avatar soft">{(u.name || u.email)[0].toUpperCase()}</span>
                  <span class="body"><span class="title">{u.name || u.email}</span><span class="excerpt">{u.email}. {u.last_login_at ? <>Last signed in {ago(u.last_login_at)}</> : "Hasn't signed in yet"}</span></span>
                  <span class="row">
                    <button type="button" class="btn btn-ghost btn-sm" data-open-dialog={`pw-${u.id}`}><Icon name="key-round" />Reset password</button>
                    <form method="post" action={`/admin/businesses/${b.id}/owners/${u.id}/remove`} data-confirm={`Remove ${u.email}'s access to ${b.name}? They will be signed out.`} data-confirm-label="Remove access">
                      <Csrf token={p.csrf} /><button class="btn btn-ghost btn-sm" type="submit"><Icon name="trash-2" />Remove</button>
                    </form>
                  </span>
                  <dialog id={`pw-${u.id}`} aria-labelledby={`pw-title-${u.id}`}>
                    <form method="post" action={`/admin/businesses/${b.id}/owners/${u.id}/password`}>
                      <Csrf token={p.csrf} />
                      <div class="dialog-body">
                        <span class="dialog-icon violet"><Icon name="key-round" size={22} /></span>
                        <h2 id={`pw-title-${u.id}`}>New password for {u.email}</h2>
                        <p class="muted">They'll be signed out everywhere. Share the new password privately and ask them to change it.</p>
                        <div class="field"><label for={`pw-input-${u.id}`}>New password</label><input class="input" id={`pw-input-${u.id}`} name="password" type="password" minlength={12} required autocomplete="new-password" /><p class="hint">At least 12 characters.</p></div>
                      </div>
                      <div class="dialog-actions"><button type="button" class="btn btn-secondary" data-close-dialog>Cancel</button><button class="btn btn-primary" type="submit">Set password</button></div>
                    </form>
                  </dialog>
                </li>
              ))}</ul>
            ) : null}
            <form class="card-body stack" method="post" action={`/admin/businesses/${b.id}/owners`} novalidate data-busy>
              <Csrf token={p.csrf} />
              <h3 class="label">{p.owners.length ? 'Add another owner' : 'Give the owner a login'}</h3>
              <div class="form-grid">
                <div class="field"><label for="owner-email">Email</label><input class="input" id="owner-email" name="email" type="email" required autocomplete="off" value={p.ownerForm?.email || ''} {...invalid(p.errors, 'email')} /><FieldError errors={p.errors} name="email" /></div>
                <div class="field"><label for="owner-name">Name <span class="optional">(optional)</span></label><input class="input" id="owner-name" name="name" maxlength={120} autocomplete="off" value={p.ownerForm?.name || ''} /></div>
                <div class="field full"><label for="owner-password">Temporary password</label><input class="input" id="owner-password" name="password" type="password" minlength={12} autocomplete="new-password" {...invalid(p.errors, 'password')} />
                  <p class="hint">At least 12 characters. Not needed if this email already has an owner account.</p><FieldError errors={p.errors} name="password" /></div>
              </div>
              <div><button class="btn btn-secondary" type="submit"><Icon name="user-plus" /><span>Grant access</span></button></div>
            </form>
          </section>
          <section class="card">
            <div class="card-head"><div><h2>Danger zone</h2><p>Archiving disables the public page while retaining recoverable records.</p></div></div>
            <div class="card-body row">
              <form method="post" action={`/admin/businesses/${b.id}/status`} data-confirm={b.active ? `Deactivate ${b.name}? Its review page and QR code stop working until you activate it again.` : undefined} data-confirm-label="Deactivate">
                <Csrf token={p.csrf} /><input type="hidden" name="active" value={b.active ? '0' : '1'} />
                <button class="btn btn-secondary" type="submit"><Icon name="power" />{b.active ? 'Deactivate' : 'Activate'}</button>
              </form>
              <button type="button" class="btn btn-danger" data-open-dialog="delete-dialog"><Icon name="archive" />Archive business</button>
            </div>
            <dialog id="delete-dialog" aria-labelledby="delete-title">
              <form method="post" action={`/admin/businesses/${b.id}/delete`}>
                <Csrf token={p.csrf} />
                <div class="dialog-body">
                  <span class="dialog-icon"><Icon name="trash-2" size={22} /></span>
                  <h2 id="delete-title">Archive {b.name}?</h2>
                  <p class="muted">This disables the review page and printed QR codes, but retains records so an operator can recover them directly in D1.</p>
                  <div class="field"><label for="confirm-slug">Type <strong>{b.slug}</strong> to confirm</label><input class="input" id="confirm-slug" name="confirm" required autocomplete="off" spellcheck={false} data-match={b.slug} /></div>
                </div>
                <div class="dialog-actions"><button type="button" class="btn btn-secondary" data-close-dialog>Cancel</button><button class="btn btn-danger-solid" type="submit" data-match-target disabled>Archive business</button></div>
              </form>
            </dialog>
          </section>
        </div>
        <aside class="stack-lg">
          <section class="card">
            <div class="card-head"><h2>QR code</h2><a class="btn btn-ghost btn-sm" href={`/app/businesses/${b.id}/qr`}>Manage</a></div>
            <div class="card-body stack">
              <div class="qr-frame"><img src={`/app/businesses/${b.id}/qr.png`} alt={`QR code linking to ${p.url}`} width={230} height={230} /></div>
              <div class="urlbox"><code>{p.url}</code><button type="button" class="btn btn-secondary btn-sm" data-copy={p.url}><Icon name="copy" />Copy</button></div>
              <div class="row">
                <a class="btn btn-primary btn-sm" href={`/app/businesses/${b.id}/card.pdf`}><Icon name="printer" />Card PDF</a>
                <a class="btn btn-secondary btn-sm" href={`/app/businesses/${b.id}/qr.png?download=1`}><Icon name="download" />PNG</a>
                <a class="btn btn-secondary btn-sm" href={`/app/businesses/${b.id}/qr.svg?download=1`}><Icon name="download" />SVG</a>
              </div>
            </div>
          </section>
          <section class="card">
            <div class="card-head"><div><h2>Review suggestions</h2><p>{p.suggestions.length} ideas customers can edit</p></div><a class="btn btn-ghost btn-sm" href={`/admin/businesses/${b.id}/suggestions`}><Icon name="pencil" />Edit</a></div>
            <ul class="list">{p.suggestions.slice(0, 3).map((s) => <li class="item"><span class="body"><span class="title">{s.title}</span><span class="excerpt">{s.text}</span></span></li>)}</ul>
          </section>
        </aside>
      </div>
    </>
  );
};

// ---------------------------------------------------------------- suggestions editor

const SuggRow: FC<{ s?: Suggestion; n?: number }> = ({ s, n }) => (
  <li class="sugg" data-sugg>
    <div class="order">
      <span class="num" data-num>{n ?? ''}</span>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-move="-1" title="Move up"><Icon name="chevron-down" cls="flip" /><span class="sr-only">Move up</span></button>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-move="1" title="Move down"><Icon name="chevron-down" /><span class="sr-only">Move down</span></button>
    </div>
    <div class="fields">
      <label class="field"><span class="label">Title</span><input class="input" name="title" maxlength={80} value={s?.title || ''} required /></label>
      <label class="field"><span class="label">Category</span><input class="input" name="category" maxlength={40} value={s?.category || 'General'} /></label>
      <label class="field full"><span class="label">Suggested text</span><textarea class="textarea" name="text" maxlength={500} required>{s?.text || ''}</textarea></label>
    </div>
    <div><button type="button" class="btn btn-ghost btn-icon btn-sm" data-remove title="Remove"><Icon name="trash-2" /><span class="sr-only">Remove suggestion</span></button></div>
  </li>
);

export const SuggestionsEditor: FC<{ csrf: string; b: Business; rows: Suggestion[]; error?: string }> = ({ csrf, b, rows, error }) => (
  <>
    <div class="page-head">
      <div><h1>Review suggestions</h1><p>Customers who rate 4 or 5 stars can pick one of these, change it into their own words and post it on Google. Write plain statements a customer would only choose if true. No placeholders.</p></div>
      <div class="actions">
        <form method="post" action={`/admin/businesses/${b.id}/suggestions/reset`} data-confirm={`Replace all suggestions with the ${INDUSTRIES[b.industry] || 'General'} defaults? Your edits will be lost.`} data-confirm-label="Reset">
          <Csrf token={csrf} /><button class="btn btn-secondary" type="submit"><Icon name="rotate-ccw" />Reset to defaults</button>
        </form>
        <a class="btn btn-secondary" href={`/r/${b.slug}`} target="_blank" rel="noopener"><Icon name="eye" />Preview page</a>
      </div>
    </div>
    {error ? <Alert kind="error">{error}</Alert> : null}
    <form method="post" novalidate data-dirty-guard data-busy class="card" id="sugg-form">
      <Csrf token={csrf} />
      <div class="card-body stack">
        <ol class="sugg-list" id="sugg-list">{rows.map((s, i) => <SuggRow s={s} n={i + 1} />)}</ol>
        <template id="sugg-template"><SuggRow /></template>
        <div class="row"><button type="button" class="btn btn-soft" data-add-sugg><Icon name="plus" />Add suggestion</button><span class="hint" data-sugg-count></span></div>
        <div class="form-bar">
          <span class="dirty" data-dirty-note hidden><Icon name="circle-dot" size={14} />Unsaved changes</span>
          <a class="btn btn-secondary" href={`/admin/businesses/${b.id}`}>Cancel</a>
          <button class="btn btn-primary" type="submit"><span>Save suggestions</span></button>
        </div>
      </div>
    </form>
  </>
);
