import type { Child } from 'hono/jsx';
import type { Auth, Ctx } from '../types';
import { all } from './db';
import { NOTICES } from '../ui/components';
import { AppShell } from '../ui/layout';

export interface ShellOpts {
  title: string;
  nav: string;
  crumbs: Child;
  head?: Child;
  activeBusinessId?: number;
}

/** Render a signed-in page inside the application shell. */
export async function page(c: Ctx, auth: Auth, opts: ShellOpts, body: Child, status = 200) {
  const memberBusinesses = auth.isAdmin
    ? []
    : await all<{ id: number; name: string }>(c.env.DB,
      `SELECT b.id, b.name FROM businesses b JOIN business_members m ON m.business_id = b.id WHERE m.user_id = ? ORDER BY b.name`, auth.user.id);
  const notice = NOTICES[c.req.query('notice') || ''];
  return c.html(
    <AppShell {...opts} auth={auth} collapsed={c.get('sidebarCollapsed')} notice={notice} memberBusinesses={memberBusinesses}>
      {body}
    </AppShell>,
    status as 200,
  );
}

export const crumb = (items: [label: string, href?: string][]) => (
  <>
    {items.map(([label, href], i) => (
      <>
        {i > 0 ? <svg class="icon" width={14} height={14} aria-hidden="true"><use href="/static/icons.svg?v=3.0.0#chevron-right" /></svg> : null}
        {href ? <a href={href} class="truncate">{label}</a> : <span aria-current="page" class="truncate">{label}</span>}
      </>
    ))}
  </>
);
