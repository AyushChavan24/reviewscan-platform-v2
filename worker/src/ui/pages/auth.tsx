import type { FC } from 'hono/jsx';
import type { Auth } from '../../types';
import { Alert, Csrf, FieldError, Icon, invalid } from '../components';
import { AppShell, Document } from '../layout';

const Aside: FC = () => (
  <aside class="auth-aside" aria-hidden="true">
    <span class="brand"><span class="brand-mark"><Icon name="star" cls="fill" /></span><span class="brand-text"><span class="brand-name">ReviewScan</span><span class="brand-role">QR reviews for local businesses</span></span></span>
    <div>
      <h2>Every counter card becomes a quiet way to hear from customers.</h2>
      <div class="mock">
        <div class="mock-card"><span class="tile"><Icon name="scan-line" /></span><span><strong>Customer scans the card</strong><span>No app or sign-up needed</span></span></div>
        <div class="mock-card"><span class="tile"><Icon name="star" /></span><span><strong>Rates the visit in one tap</strong><span class="mock-stars">{[1, 2, 3, 4, 5].map(() => <Icon name="star" />)}</span></span></div>
        <div class="mock-card"><span class="tile"><Icon name="send" /></span><span><strong>Posts on Google or writes to you</strong><span>Private feedback lands in your inbox</span></span></div>
      </div>
    </div>
    <small>ReviewScan never posts reviews on anyone's behalf.</small>
  </aside>
);

const Brand: FC = () => (
  <a class="auth-brand" href="/login"><span class="brand-mark"><Icon name="star" cls="fill" /></span><span class="brand-name">ReviewScan</span></a>
);

export const LoginPage: FC<{ title: string; subtitle: string; error?: string; email: string; prelogin: string; next: string; audience: string }> = (p) => (
  <Document title={`${p.title} · ReviewScan`} css={['ui', 'app']} js={['app']}>
    <div class="auth">
      <main class="auth-panel" id="main">
        <form class="auth-form" action="/login" method="post" novalidate data-busy>
          <Brand />
          <div><h1>{p.title}</h1><p class="lede">{p.subtitle}</p></div>
          {p.error ? <Alert kind="error">{p.error}</Alert> : null}
          <input type="hidden" name="prelogin" value={p.prelogin} />
          <input type="hidden" name="next" value={p.next} />
          <input type="hidden" name="audience" value={p.audience} />
          <div class="field">
            <label for="email">Email</label>
            <input class="input" id="email" name="email" type="email" autocomplete="username" required value={p.email} autofocus={!p.email} />
          </div>
          <div class="field">
            <div class="between"><label for="password" class="label">Password</label></div>
            <input class="input" id="password" name="password" type="password" autocomplete="current-password" required autofocus={Boolean(p.email)} />
          </div>
          <button class="btn btn-primary btn-lg btn-block" type="submit"><span>Sign in</span></button>
          <p class="hint">Forgot your password? Your ReviewScan administrator can reset it.{' '}
            {p.audience === 'owner' ? <a href="/admin/login">Administrator sign in</a> : <a href="/owner/login">Business owner sign in</a>}</p>
        </form>
      </main>
      <Aside />
    </div>
  </Document>
);

export const SetupPage: FC<{ configured: boolean; errors: Record<string, string>; values: { email?: string; name?: string } }> = ({ configured, errors, values }) => (
  <Document title="Set up ReviewScan" css={['ui', 'app']} js={['app']}>
    <div class="auth">
      <main class="auth-panel" id="main">
        <form class="auth-form" action="/setup" method="post" novalidate data-busy>
          <Brand />
          <div><h1>Create the first administrator</h1><p class="lede">This page works once. After an administrator exists it disappears.</p></div>
          {!configured ? <Alert kind="warning">The <code>SETUP_TOKEN</code> secret isn't set, so setup is locked. Add it in Cloudflare (Settings → Variables and Secrets), then reload.</Alert> : null}
          {Object.keys(errors).length ? <Alert kind="error">Check the highlighted fields.</Alert> : null}
          <div class="field">
            <label for="token">Setup token</label>
            <input class="input" id="token" name="token" type="password" autocomplete="off" required {...invalid(errors, 'token')} />
            <p class="hint">The value of the <code>SETUP_TOKEN</code> secret.</p>
            <FieldError errors={errors} name="token" />
          </div>
          <div class="field"><label for="name">Your name</label><input class="input" id="name" name="name" maxlength={120} value={values.name || ''} autocomplete="name" /></div>
          <div class="field"><label for="email">Email</label><input class="input" id="email" name="email" type="email" required value={values.email || ''} autocomplete="username" {...invalid(errors, 'email')} /><FieldError errors={errors} name="email" /></div>
          <div class="field"><label for="password">Password</label><input class="input" id="password" name="password" type="password" minlength={12} required autocomplete="new-password" {...invalid(errors, 'password')} /><p class="hint">At least 12 characters. A short sentence works well.</p><FieldError errors={errors} name="password" /></div>
          <div class="field"><label for="confirm">Confirm password</label><input class="input" id="confirm" name="confirm" type="password" required autocomplete="new-password" {...invalid(errors, 'confirm')} /><FieldError errors={errors} name="confirm" /></div>
          <button class="btn btn-primary btn-lg btn-block" type="submit" disabled={!configured}><span>Create administrator</span></button>
        </form>
      </main>
      <Aside />
    </div>
  </Document>
);

export const ErrorPage: FC<{ code: number; title: string; message: string; signedIn: boolean }> = (p) => (
  <Document title={`${p.title} · ReviewScan`} css={['ui', 'app']}>
    <main class="error-page" id="main">
      <div class="error-card">
        <span class="code">{p.code}</span>
        <h1>{p.title}</h1>
        <p>{p.message}</p>
        <div class="row center">
          {p.signedIn
            ? <a class="btn btn-primary" href="/dashboard"><Icon name="layout-dashboard" />Go to dashboard</a>
            : <a class="btn btn-secondary" href="/login">Sign in</a>}
        </div>
      </div>
    </main>
  </Document>
);

export const ConfigErrorPage: FC<{ problems: string[] }> = ({ problems }) => (
  <Document title="Configuration needed · ReviewScan" css={['ui', 'app']}>
    <main class="error-page" id="main">
      <div class="error-card">
        <span class="code"><Icon name="settings" size={30} /></span>
        <h1>ReviewScan needs configuration</h1>
        <p>The site refuses to run with unsafe production settings. Fix the following in Cloudflare (Workers → reviewscan → Settings → Variables and Secrets), then reload:</p>
        <ul>{problems.map((p) => <li>{p}</li>)}</ul>
      </div>
    </main>
  </Document>
);

export interface EmailInfo { provider: string; configured: boolean; result?: { ok: boolean; message: string } }

export const AccountPage: FC<{ auth: Auth; errors: Record<string, string>; email?: EmailInfo }> = ({ auth, errors, email }) => (
  <>
    <div class="page-head"><div><h1>Account settings</h1><p>Signed in as {auth.user.email} ({auth.isAdmin ? 'administrator' : 'business owner'}).</p></div></div>
    <form class="card" method="post" action="/account/profile" data-busy>
      <Csrf token={auth.csrf} />
      <div class="card-body">
        <section class="section">
          <div class="intro"><h2><Icon name="circle-user" />Profile</h2><p>Your name appears in the header and the activity log.</p></div>
          <div class="stack">
            <div class="field"><label for="name">Name</label><input class="input" id="name" name="name" maxlength={120} value={auth.user.name} autocomplete="name" /></div>
            <div class="field"><label for="acct-email">Email</label><input class="input" id="acct-email" value={auth.user.email} readonly /><p class="hint">Ask an administrator to change your sign-in email.</p></div>
            <div><button class="btn btn-secondary" type="submit"><span>Save profile</span></button></div>
          </div>
        </section>
      </div>
    </form>
    <form class="card" method="post" action="/account/password" novalidate data-busy>
      <Csrf token={auth.csrf} />
      <div class="card-body">
        <section class="section">
          <div class="intro"><h2><Icon name="lock" />Password</h2><p>Changing your password signs you out on every device.</p></div>
          <div class="stack">
            <div class="field"><label for="current_password">Current password</label><input class="input" id="current_password" name="current_password" type="password" autocomplete="current-password" required {...invalid(errors, 'current_password')} /><FieldError errors={errors} name="current_password" /></div>
            <div class="field"><label for="new_password">New password</label><input class="input" id="new_password" name="new_password" type="password" autocomplete="new-password" minlength={12} required {...invalid(errors, 'new_password')} /><p class="hint">At least 12 characters. A short sentence is easy to remember and hard to guess.</p><FieldError errors={errors} name="new_password" /></div>
            <div class="field"><label for="confirm_password">Confirm new password</label><input class="input" id="confirm_password" name="confirm_password" type="password" autocomplete="new-password" required {...invalid(errors, 'confirm_password')} /><FieldError errors={errors} name="confirm_password" /></div>
            <div><button class="btn btn-primary" type="submit"><Icon name="lock" /><span>Change password</span></button></div>
          </div>
        </section>
      </div>
    </form>
    {auth.isAdmin && email ? (
      <form class="card" method="post" action="/account/test-email" data-busy>
        <Csrf token={auth.csrf} />
        <div class="card-body">
          <section class="section">
            <div class="intro"><h2><Icon name="mail-check" />Email delivery</h2><p>Owner alerts for private feedback.</p></div>
            <div class="stack">
              {email.result ? <Alert kind={email.result.ok ? 'success' : 'error'}>{email.result.message}</Alert> : null}
              <dl class="dl">
                <dt>Provider</dt><dd>{email.provider === 'none' ? 'Not configured' : email.provider === 'smtp' ? 'SMTP (for example Gmail)' : 'HTTPS email API (Resend)'}</dd>
                <dt>Status</dt><dd>{email.configured ? <span class="badge badge-success">Ready</span> : <span class="badge badge-warning">Settings incomplete</span>}</dd>
              </dl>
              <p class="hint">Sends one test message to your own address, {auth.user.email}. “Accepted” means the mail service took the message; check your inbox and spam folder to confirm delivery.</p>
              <div><button class="btn btn-secondary" type="submit" disabled={!email.configured}><Icon name="send" /><span>Send a test email to me</span></button></div>
            </div>
          </section>
        </div>
      </form>
    ) : null}
  </>
);

export { AppShell };
