import type { Child, FC } from 'hono/jsx';
import type { Auth, Business } from '../types';
import { ASSET_V, Alert, Csrf, Icon } from './components';

export const Document: FC<{ title: string; css: string[]; js?: string[]; modules?: string[]; head?: Child; bodyClass?: string; children?: Child; themeColor?: string }> = (p) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <meta name="robots" content="noindex, nofollow" />
      <meta name="theme-color" content={p.themeColor || '#17152D'} />
      <title>{p.title}</title>
      <link rel="preload" href="/static/fonts/inter-var.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
      <link rel="icon" href="/static/favicon.svg" type="image/svg+xml" />
      {p.css.map((f) => <link rel="stylesheet" href={`/static/css/${f}.css?v=${ASSET_V}`} />)}
      {p.head}
      {(p.js || []).map((f) => <script src={`/static/js/${f}.js?v=${ASSET_V}`} defer></script>)}
      {(p.modules || []).map((f) => <script type="module" src={`/static/js/${f}.js?v=${ASSET_V}`}></script>)}
    </head>
    <body class={p.bodyClass}>{p.children}</body>
  </html>
);

export interface ShellProps {
  title: string;
  auth: Auth;
  nav: string;
  collapsed: boolean;
  crumbs: Child;
  notice?: string;
  head?: Child;
  memberBusinesses?: Pick<Business, 'id' | 'name'>[];
  activeBusinessId?: number;
  unread?: number;
  children?: Child;
}

const NavLink: FC<{ href: string; icon: string; current: boolean; children: Child; count?: number }> = ({ href, icon, current, children, count }) => (
  <a href={href} aria-current={current ? 'page' : undefined} title={typeof children === 'string' ? children : undefined}>
    <Icon name={icon} />
    <span class="label-text">{children}</span>
    {count ? <span class="count num">{count}</span> : null}
  </a>
);

export const AppShell: FC<ShellProps> = (p) => {
  const u = p.auth.user;
  const initial = ([...(u.name || u.email)][0] || 'R').toUpperCase();
  return (
    <Document title={`${p.title} · ReviewScan`} css={['ui', 'app']} js={['app']} head={p.head}>
      <a class="skip-link" href="#main">Skip to content</a>
      <div class={`shell${p.collapsed ? ' is-collapsed' : ''}`} id="shell">
        <aside class="sidebar" id="sidebar" aria-label="Main navigation">
          <a class="brand" href="/dashboard">
            <span class="brand-mark"><Icon name="star" cls="fill" /></span>
            <span class="brand-text"><span class="brand-name">ReviewScan</span><span class="brand-role">{p.auth.isAdmin ? 'Admin workspace' : 'Business owner'}</span></span>
          </a>
          <nav class="nav">
            {p.auth.isAdmin ? (
              <>
                <span class="nav-group">Workspace</span>
                <NavLink href="/admin" icon="layout-dashboard" current={p.nav === 'dashboard'}>Dashboard</NavLink>
                <NavLink href="/admin/businesses" icon="building-2" current={p.nav === 'businesses'}>Businesses</NavLink>
                <NavLink href="/admin/feedback" icon="message-square-text" current={p.nav === 'feedback'} count={p.unread}>Feedback</NavLink>
                <NavLink href="/admin/qr" icon="qr-code" current={p.nav === 'qr'}>QR codes</NavLink>
                <span class="nav-group">Records</span>
                <NavLink href="/admin/audit" icon="scroll-text" current={p.nav === 'audit'}>Activity log</NavLink>
              </>
            ) : (
              <>
                <NavLink href="/app" icon="layout-dashboard" current={p.nav === 'overview'}>Overview</NavLink>
                {(p.memberBusinesses || []).map((b) => (
                  <>
                    <span class="nav-group truncate">{b.name}</span>
                    <NavLink href={`/app/businesses/${b.id}/feedback`} icon="inbox" current={p.nav === 'feedback' && p.activeBusinessId === b.id}>Inbox</NavLink>
                    <NavLink href={`/app/businesses/${b.id}/qr`} icon="qr-code" current={p.nav === 'qr' && p.activeBusinessId === b.id}>QR code</NavLink>
                  </>
                ))}
              </>
            )}
            <span class="nav-group">You</span>
            <NavLink href="/account" icon="settings" current={p.nav === 'account'}>Account settings</NavLink>
          </nav>
          <div class="sidebar-foot">
            <button class="collapse-btn" type="button" data-collapse aria-pressed={p.collapsed ? 'true' : 'false'} title="Collapse sidebar">
              <Icon name={p.collapsed ? 'panel-left-open' : 'panel-left-close'} />
              <span class="label-text">Collapse sidebar</span>
            </button>
          </div>
        </aside>
        <div class="scrim" data-nav-close></div>
        <div class="main">
          <header class="topbar">
            <button class="btn btn-ghost btn-icon menu-btn" type="button" aria-controls="sidebar" aria-expanded="false" data-nav-toggle>
              <Icon name="menu" size={20} /><span class="sr-only">Open navigation</span>
            </button>
            <nav class="crumbs" aria-label="Breadcrumb">{p.crumbs}</nav>
            {p.auth.isAdmin ? (
              <form class="topbar-search" action="/admin/businesses" method="get" role="search">
                <Icon name="search" />
                <label class="sr-only" for="global-search">Search businesses</label>
                <input class="input" id="global-search" type="search" name="q" placeholder="Search businesses" autocomplete="off" data-hotkey="/" />
                <kbd aria-hidden="true">/</kbd>
              </form>
            ) : null}
            <details class="account" data-menu>
              <summary aria-label={`Account menu for ${u.email}`}>
                <span class="avatar">{initial}</span>
                <span class="who"><strong>{u.name || u.email}</strong><span>{p.auth.isAdmin ? 'Administrator' : 'Business owner'}</span></span>
                <Icon name="chevron-down" size={16} cls="muted" />
              </summary>
              <div class="menu" role="menu">
                <div class="menu-head"><strong>{u.name || 'Signed in'}</strong><span>{u.email}</span></div>
                <a href="/account" role="menuitem"><Icon name="settings" />Account settings</a>
                <form action="/logout" method="post">
                  <Csrf token={p.auth.csrf} />
                  <button type="submit" role="menuitem"><Icon name="log-out" />Sign out</button>
                </form>
              </div>
            </details>
          </header>
          <main class="content" id="main" tabindex={-1}>
            {p.notice ? <Alert kind="success" dismiss>{p.notice}</Alert> : null}
            {p.children}
          </main>
        </div>
      </div>
      <div class="toasts" id="toasts" aria-live="polite"></div>
      <dialog id="confirm-dialog" aria-labelledby="confirm-title">
        <form method="dialog">
          <div class="dialog-body">
            <span class="dialog-icon"><Icon name="triangle-alert" size={22} /></span>
            <h2 id="confirm-title">Are you sure?</h2>
            <p class="muted" id="confirm-text"></p>
          </div>
          <div class="dialog-actions">
            <button class="btn btn-secondary" value="cancel">Cancel</button>
            <button class="btn btn-primary" value="ok" id="confirm-ok">Confirm</button>
          </div>
        </form>
      </dialog>
    </Document>
  );
};
