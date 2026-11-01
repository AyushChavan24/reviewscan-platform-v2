/** Screens shared by owners and administrators (feedback inbox, detail, QR). */
import type { FC } from 'hono/jsx';
import type { AuditEntry, Auth, Business, Feedback } from '../../types';
import { TOPIC_LABELS } from '../../lib/i18n';
import { Alert, Csrf, EmailBadge, Empty, Icon, Monogram, Pager, type PageInfo, Stars, StatusBadge, Time } from '../components';
import { actionLabel } from './admin';

export const FeedbackRow: FC<{ f: Feedback; showBusiness?: boolean }> = ({ f, showBusiness }) => (
  <a class={`fb${f.read_at ? '' : ' unread'}`} href={`/app/feedback/${f.id}`}>
    <span class="dot" aria-hidden="true"></span>
    <span>
      {showBusiness && f.business_name ? <span class="biz-line"><span class={`monogram sm brand-${f.business_id}`} aria-hidden="true">{(f.business_name[0] || 'B').toUpperCase()}</span>{f.business_name}</span> : null}
      <span class="msg">{f.read_at ? '' : <span class="sr-only">Unread. </span>}{f.message}</span>
      <span class="who">
        <span class="row"><Icon name="user-round" />{f.name || 'Anonymous'}</span>
        {f.topics ? f.topics.split(',').filter(Boolean).slice(0, 3).map((t) => <span class="chip">{TOPIC_LABELS[t] || t}</span>) : null}
      </span>
    </span>
    <span class="side"><Stars n={f.rating} size={14} /><Time ts={f.created_at} relative /><EmailBadge f={f} /></span>
  </a>
);

export const OwnerHome: FC<{ businesses: (Business & { total: number; unread: number })[]; stats: { total: number; unread: number; month: number; avg: number | null }; recent: Feedback[] }> = ({ businesses, stats, recent }) => (
  <>
    <div class="page-head">
      <div><h1>{businesses.length === 1 ? businesses[0].name : 'Your businesses'}</h1><p>Private feedback from customers who scanned your QR code. These messages are never posted publicly.</p></div>
      {businesses.length === 1 ? <div class="actions"><a class="btn btn-secondary" href={`/app/businesses/${businesses[0].id}/qr`}><Icon name="qr-code" />QR code</a><a class="btn btn-primary" href={`/app/businesses/${businesses[0].id}/feedback`}><Icon name="inbox" />Open inbox</a></div> : null}
    </div>
    {!businesses.length ? (
      <section class="card"><Empty icon="building-2" title="No business linked yet" text="Your account isn't connected to a business yet. Ask your ReviewScan administrator to grant access." /></section>
    ) : (
      <>
        <section class="metrics" aria-label="Feedback summary">
          <div class="metric"><span class="metric-top"><span class="label">Private feedback</span><span class="tile green"><Icon name="message-square-text" /></span></span><span class="value">{stats.total}</span><span class="sub">All time</span></div>
          <div class="metric"><span class="metric-top"><span class="label">Unread</span><span class="tile"><Icon name="mail-open" /></span></span><span class="value">{stats.unread}</span><span class="sub">Not opened yet</span></div>
          <div class="metric"><span class="metric-top"><span class="label">This month</span><span class="tile amber"><Icon name="clock" /></span></span><span class="value">{stats.month}</span><span class="sub">Since the 1st (UTC)</span></div>
          <div class="metric"><span class="metric-top"><span class="label">Average private rating</span><span class="tile grey"><Icon name="star" /></span></span><span class="value">{stats.avg === null ? '—' : stats.avg.toFixed(1)}</span><span class="sub">Private messages only, not Google</span></div>
        </section>
        <div class="grid-main">
          <section class="card">
            <div class="card-head"><div><h2>Latest feedback</h2><p>Open a message to read it in full</p></div>{businesses.length === 1 ? <a class="btn btn-ghost btn-sm" href={`/app/businesses/${businesses[0].id}/feedback`}>Inbox<Icon name="arrow-right" /></a> : null}</div>
            {recent.length ? <ul class="list">{recent.map((f) => <li><FeedbackRow f={f} showBusiness={businesses.length > 1} /></li>)}</ul>
              : <Empty icon="inbox" title="Your inbox is empty" text="When a customer chooses to write to you privately, the message appears here and you get an email." />}
          </section>
          <aside class="stack-lg">{businesses.map((b) => (
            <section class="card">
              <div class="card-body stack">
                <div class="biz"><Monogram b={b} size="lg" /><div class="truncate"><strong class="biz-name">{b.name}</strong><span class="biz-sub">/r/{b.slug}</span></div></div>
                <div class="row"><StatusBadge active={b.active} /><span class="hint num">{b.total} messages, {b.unread} unread</span></div>
                <div class="row">
                  <a class="btn btn-secondary btn-sm" href={`/app/businesses/${b.id}/feedback`}><Icon name="inbox" />Inbox</a>
                  <a class="btn btn-secondary btn-sm" href={`/app/businesses/${b.id}/qr`}><Icon name="qr-code" />QR code</a>
                  <a class="btn btn-ghost btn-sm" href={`/r/${b.slug}`} target="_blank" rel="noopener"><Icon name="external-link" />Review page</a>
                </div>
              </div>
            </section>
          ))}</aside>
        </div>
      </>
    )}
  </>
);

export const Inbox: FC<{ b: Business; items: Feedback[]; page: PageInfo; view: string; rating: number; counts: { total: number; unread: number; failed: number }; url: URL }> = (p) => {
  const href = (changes: Record<string, string | number | null>) => {
    const params = new URLSearchParams(p.url.search);
    params.delete('notice');
    for (const [k, v] of Object.entries(changes)) v === null || v === '' || v === 0 ? params.delete(k) : params.set(k, String(v));
    const s = params.toString();
    return s ? `${p.url.pathname}?${s}` : p.url.pathname;
  };
  return (
    <>
      <div class="page-head">
        <div><h1>Inbox</h1><p>Messages {p.b.name} customers sent privately. They're kept here even when an email alert can't be delivered.</p></div>
      </div>
      <section class="card">
        <div class="toolbar">
          <nav class="tabs" aria-label="Show">
            <a href={href({ view: null, page: null })} aria-current={!p.view ? 'true' : undefined}>All<span class="num">{p.counts.total}</span></a>
            <a href={href({ view: 'unread', page: null })} aria-current={p.view === 'unread' ? 'true' : undefined}>Unread<span class="num">{p.counts.unread}</span></a>
            <a href={href({ view: 'failed', page: null })} aria-current={p.view === 'failed' ? 'true' : undefined}>Email failed<span class="num">{p.counts.failed}</span></a>
          </nav>
          <form method="get" data-autosubmit class="row">
            {p.view ? <input type="hidden" name="view" value={p.view} /> : null}
            <label class="sr-only" for="f-rating">Rating</label>
            <select class="select" id="f-rating" name="rating"><option value="0">Any rating</option>{[5, 4, 3, 2, 1].map((r) => <option value={r} selected={p.rating === r}>{r} star{r === 1 ? '' : 's'}</option>)}</select>
            <noscript><button class="btn btn-secondary btn-sm">Apply</button></noscript>
          </form>
        </div>
        {p.items.length ? (
          <>
            <ul class="list">{p.items.map((f) => <li><FeedbackRow f={f} /></li>)}</ul>
            <Pager page={p.page} href={(n) => href({ page: n })} noun="messages" />
          </>
        ) : p.view || p.rating
          ? <Empty icon="list-filter" title="Nothing here" text="No messages match this view." href={p.url.pathname} action="Show all" actionIcon="x" />
          : <Empty icon="inbox" title="Your inbox is empty" text="When a customer chooses to write privately, the message appears here." />}
      </section>
    </>
  );
};

export const FeedbackDetail: FC<{ auth: Auth; f: Feedback; b: Business }> = ({ auth, f, b }) => {
  const topics = f.topics ? f.topics.split(',').filter(Boolean) : [];
  return (
    <>
      <div class="page-head">
        <div>
          <div class="title-row"><Stars n={f.rating} size={20} /><span class="muted num">{f.rating} out of 5</span>{f.read_at ? <span class="badge plain">Read</span> : <span class="badge badge-info">Unread</span>}</div>
          <h1>Message from {f.name || 'an anonymous customer'}</h1>
          <p>Sent to {b.name} on <Time ts={f.created_at} /></p>
        </div>
        <div class="actions">
          <a class="btn btn-secondary" href={`/app/businesses/${b.id}/feedback`}><Icon name="arrow-left" />Inbox</a>
          <form method="post" action={`/app/feedback/${f.id}/${f.read_at ? 'unread' : 'read'}`}><Csrf token={auth.csrf} /><button class="btn btn-secondary" type="submit"><Icon name={f.read_at ? 'mail' : 'mail-open'} />{f.read_at ? 'Mark as unread' : 'Mark as read'}</button></form>
          {f.email ? <a class="btn btn-primary" href={`mailto:${f.email}?subject=${encodeURIComponent(`Re: your feedback for ${b.name}`)}`}><Icon name="mail" />Reply by email</a> : null}
        </div>
      </div>
      <div class="grid-main">
        <section class="card">
          <div class={`card-body brand-${b.id}`}><p class="quote">{f.message}</p></div>
          {topics.length ? <div class="card-body row" aria-label="Topics"><span class="hint">About:</span>{topics.map((t) => <span class="chip">{TOPIC_LABELS[t] || t}</span>)}</div> : null}
          <div class="card-foot"><p class="hint">Sent privately. It isn't on Google, and the customer chose whether to leave contact details.</p></div>
        </section>
        <aside class="stack-lg">
          <section class="card">
            <div class="card-head"><h2>Customer</h2></div>
            <div class="card-body"><dl class="dl">
              <dt>Name</dt><dd>{f.name || 'Not provided'}</dd>
              <dt>Email</dt><dd>{f.email ? <a href={`mailto:${f.email}`}>{f.email}</a> : 'Not provided'}</dd>
              <dt>Phone</dt><dd>{f.phone ? <a href={`tel:${f.phone.replace(/[^\d+]/g, '')}`}>{f.phone}</a> : 'Not provided'}</dd>
            </dl></div>
          </section>
          <section class="card">
            <div class="card-head"><h2>Email alert</h2><EmailBadge f={f} /></div>
            <div class="card-body stack">
              <ul class="timeline">
                <li><span class="tdot ok"><Icon name="inbox" /></span><span>Saved <Time ts={f.created_at} /></span></li>
                {f.email_last_attempt_at ? <li><span class="tdot"><Icon name="send" /></span><span>Last attempt <Time ts={f.email_last_attempt_at} /> ({f.email_attempts} attempt{f.email_attempts === 1 ? '' : 's'})</span></li> : null}
                {f.email_sent_at ? <li><span class="tdot ok"><Icon name="mail-check" /></span><span>Accepted by the mail service <Time ts={f.email_sent_at} /></span></li> : null}
                {f.email_error ? <li><span class={`tdot ${f.email_status === 'failed' ? 'bad' : ''}`}><Icon name="circle-alert" /></span><span>{f.email_error}</span></li> : null}
              </ul>
              {f.email_status === 'pending' || f.email_status === 'failed' ? (
                <form method="post" action={`/app/feedback/${f.id}/retry`} data-busy><Csrf token={auth.csrf} />
                  <button class="btn btn-soft btn-sm" type="submit"><Icon name="refresh-cw" /><span>Retry email now</span></button>
                </form>
              ) : null}
              {f.email_error_permanent ? <p class="hint">This error won't fix itself. Check the email settings or the owner address, then retry.</p> : null}
            </div>
          </section>
          {auth.isAdmin ? (
            <section class="card"><div class="card-body">
              <form method="post" action={`/admin/feedback/${f.id}/delete`} data-confirm="Delete this feedback permanently? This can't be undone." data-confirm-label="Delete">
                <Csrf token={auth.csrf} /><button class="btn btn-danger btn-sm" type="submit"><Icon name="trash-2" />Delete feedback</button>
              </form>
            </div></section>
          ) : null}
        </aside>
      </div>
    </>
  );
};

export const QrPage: FC<{ auth: Auth; b: Business; url: string; localOrigin: boolean }> = ({ auth, b, url, localOrigin }) => (
  <>
    <div class="page-head">
      <div><h1>QR code{auth.isAdmin ? ` for ${b.name}` : ''}</h1><p>Print the card for counters and tables, or use the PNG and SVG files in your own designs.</p></div>
      {auth.isAdmin ? <div class="actions"><a class="btn btn-secondary" href={`/admin/businesses/${b.id}`}><Icon name="building-2" />Business details</a></div> : null}
    </div>
    {localOrigin ? <Alert kind="warning"><strong>Don't print this yet.</strong> The code points to {url.replace(/\/r\/.*/, '')}, which phones can't open. Set <code>PUBLIC_BASE_URL</code> to the public https address first.</Alert> : null}
    {!b.active ? <Alert kind="warning" icon="ban">This business is inactive, so the code opens a “paused” page until it's activated.</Alert> : null}
    {!b.google_review_url ? <Alert kind="info">No Google review link is set yet. The page still collects private feedback.</Alert> : null}
    <div class="grid-2">
      <section class="card">
        <div class="card-head"><div><h2>Review link</h2><p>Scanning the code opens this page</p></div></div>
        <div class="card-body stack">
          <div class="qr-frame"><img src={`/app/businesses/${b.id}/qr.png`} alt={`QR code linking to ${url}`} width={230} height={230} /></div>
          <div class="urlbox"><code>{url}</code><button type="button" class="btn btn-secondary btn-sm" data-copy={url}><Icon name="copy" />Copy link</button></div>
          <div class="row"><a class="btn btn-ghost btn-sm" href={url} target="_blank" rel="noopener"><Icon name="external-link" />Open the page</a></div>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Printable card</h2><p>54 × 86 mm, portrait, white with black QR</p></div></div>
        <div class="card-body stack">
          <div class="card-preview"><img src={`/app/businesses/${b.id}/card.svg`} alt="Preview of the printed review card" width={216} height={344} /></div>
          <div class="downloads">
            <a class="download" href={`/app/businesses/${b.id}/card.pdf`}><span class="tile"><Icon name="printer" /></span><span><strong>Card PDF</strong><span>One 54 × 86 mm card</span></span></a>
            <a class="download" href={`/app/businesses/${b.id}/sheet.pdf`}><span class="tile"><Icon name="file-text" /></span><span><strong>A4 sheet PDF</strong><span>9 cards with crop marks</span></span></a>
            <a class="download" href={`/app/businesses/${b.id}/qr.png?download=1`}><span class="tile"><Icon name="file-image" /></span><span><strong>PNG image</strong><span>High resolution QR</span></span></a>
            <a class="download" href={`/app/businesses/${b.id}/qr.svg?download=1`}><span class="tile"><Icon name="download" /></span><span><strong>SVG vector</strong><span>QR for print shops</span></span></a>
            <a class="download" href={`/app/businesses/${b.id}/card.svg?download=1`}><span class="tile"><Icon name="image" /></span><span><strong>Card SVG</strong><span>Editable vector card</span></span></a>
          </div>
          <p class="hint">Print at 100% scale (actual size) on a white background. Test-scan a printed copy with two phones before handing cards out.</p>
        </div>
      </section>
    </div>
  </>
);

export const AllFeedback: FC<{ items: Feedback[]; page: PageInfo; businesses: { id: number; name: string }[]; f: { business: number; rating: number; status: string }; url: URL }> = (p) => {
  const href = (n: number) => {
    const params = new URLSearchParams(p.url.search);
    params.set('page', String(n));
    params.delete('notice');
    return `/admin/feedback?${params}`;
  };
  const filtered = p.f.business || p.f.rating || p.f.status;
  return (
    <>
      <div class="page-head"><div><h1>Private feedback</h1><p>Every private message across all businesses, newest first. Owners only ever see their own business.</p></div></div>
      <section class="card">
        <form class="toolbar" method="get" data-autosubmit>
          <label class="sr-only" for="f-business">Business</label>
          <select class="select" id="f-business" name="business"><option value="0">All businesses</option>{p.businesses.map((b) => <option value={b.id} selected={p.f.business === b.id}>{b.name}</option>)}</select>
          <label class="sr-only" for="f-rating">Rating</label>
          <select class="select" id="f-rating" name="rating"><option value="0">Any rating</option>{[5, 4, 3, 2, 1].map((r) => <option value={r} selected={p.f.rating === r}>{r} star{r === 1 ? '' : 's'}</option>)}</select>
          <label class="sr-only" for="f-status">Email status</label>
          <select class="select" id="f-status" name="status"><option value="">Any email status</option>{([['sent', 'Sent'], ['pending', 'Pending'], ['failed', 'Failed']] as const).map(([k, l]) => <option value={k} selected={p.f.status === k}>{l}</option>)}</select>
          <noscript><button class="btn btn-secondary btn-sm">Apply</button></noscript>
          {filtered ? <a class="btn btn-ghost btn-sm" href="/admin/feedback"><Icon name="x" />Clear filters</a> : null}
        </form>
        {p.items.length ? (
          <><ul class="list">{p.items.map((f) => <li><FeedbackRow f={f} showBusiness /></li>)}</ul><Pager page={p.page} href={href} noun="messages" /></>
        ) : filtered
          ? <Empty icon="list-filter" title="Nothing matches these filters" text="Try a different business, rating or email status." href="/admin/feedback" action="Clear filters" actionIcon="x" />
          : <Empty icon="inbox" title="No private feedback yet" text="Customers who rate 1 to 3 stars, or who prefer to write privately, appear here." />}
      </section>
    </>
  );
};

export const QrIndex: FC<{ items: Business[]; page: PageInfo; q: string; base: string; localOrigin: boolean }> = (p) => (
  <>
    <div class="page-head"><div><h1>QR codes</h1><p>Print-ready cards and QR files for every business. Codes point to <strong>{p.base}</strong>.</p></div></div>
    {p.localOrigin ? <Alert kind="warning"><strong>Don't print these yet.</strong> The public address is a local one, so customers' phones can't open it. Set <code>PUBLIC_BASE_URL</code> to your https address first.</Alert> : null}
    <form class="row" method="get" role="search">
      <div class="searchbox"><Icon name="search" /><label class="sr-only" for="qr-q">Search businesses</label><input class="input" id="qr-q" type="search" name="q" value={p.q} placeholder="Search businesses" maxlength={80} /></div>
      <button class="btn btn-secondary" type="submit">Search</button>
    </form>
    {p.items.length ? (
      <>
        <div class="qr-grid">{p.items.map((b) => (
          <article class="card qr-tile">
            <div class="between"><div class="biz"><Monogram b={b} size="sm" /><a class="biz-name truncate" href={`/app/businesses/${b.id}/qr`}>{b.name}</a></div><StatusBadge active={b.active} /></div>
            <img src={`/app/businesses/${b.id}/qr.png`} alt={`QR code for ${b.name}`} width={128} height={128} loading="lazy" />
            <p class="hint truncate">/r/{b.slug}</p>
            <div class="row">
              <a class="btn btn-primary btn-sm" href={`/app/businesses/${b.id}/card.pdf`}><Icon name="printer" />Card</a>
              <a class="btn btn-secondary btn-sm" href={`/app/businesses/${b.id}/qr.png?download=1`}>PNG</a>
              <a class="btn btn-secondary btn-sm" href={`/app/businesses/${b.id}/qr.svg?download=1`}>SVG</a>
              <button type="button" class="btn btn-ghost btn-icon btn-sm" data-copy={`${p.base}/r/${b.slug}`} title="Copy review link"><Icon name="copy" /><span class="sr-only">Copy link for {b.name}</span></button>
            </div>
          </article>
        ))}</div>
        {p.page.pages > 1 ? <div class="card"><Pager page={p.page} href={(n) => `/admin/qr?page=${n}${p.q ? `&q=${encodeURIComponent(p.q)}` : ''}`} noun="businesses" /></div> : null}
      </>
    ) : <div class="card">{p.q ? <Empty icon="search" title="No businesses match" text="Try another search." /> : <Empty icon="qr-code" title="No QR codes yet" text="Each business gets a QR code as soon as it is created." href="/admin/businesses/new" action="Add business" />}</div>}
  </>
);

export const AuditLog: FC<{ items: AuditEntry[]; page: PageInfo }> = ({ items, page }) => (
  <>
    <div class="page-head"><div><h1>Activity log</h1><p>Administrative changes, newest first. Passwords and customer messages are never recorded here.</p></div></div>
    <section class="card">
      {items.length ? (
        <>
          <div class="table-wrap"><table class="table cards">
            <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Action</th><th scope="col">Details</th></tr></thead>
            <tbody>{items.map((a) => (
              <tr>
                <td class="primary"><Time ts={a.created_at} /></td>
                <td data-label="Who"><span class="truncate">{a.actor_email}</span></td>
                <td data-label="Action"><span class="badge badge-info plain">{actionLabel(a.action)}</span></td>
                <td data-label="Details"><span class="muted">{a.detail || '—'}</span>{a.target_type === 'business' && a.target_id && a.action !== 'business.deleted' ? <> <a href={`/admin/businesses/${a.target_id}`}>Open</a></> : null}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <Pager page={page} href={(n) => `/admin/audit?page=${n}`} noun="entries" />
        </>
      ) : <Empty icon="scroll-text" title="No activity yet" text="Changes to businesses, owners and suggestions are recorded here." />}
    </section>
  </>
);
