/** Thin, typed helpers over the D1 binding. All queries use bound parameters. */

export type Row = Record<string, unknown>;

export function nowIso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString().slice(0, 19).replace('T', ' ');
}

export const minutesAgo = (m: number) => nowIso(-m * 60_000);

export async function first<T = Row>(db: D1Database, sql: string, ...params: unknown[]): Promise<T | null> {
  return (await db.prepare(sql).bind(...params).first<T>()) ?? null;
}

export async function all<T = Row>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...params).all<T>()).results ?? [];
}

export async function run(db: D1Database, sql: string, ...params: unknown[]): Promise<D1Result> {
  return db.prepare(sql).bind(...params).run();
}

export async function scalar<T = number>(db: D1Database, sql: string, ...params: unknown[]): Promise<T> {
  const row = await db.prepare(sql).bind(...params).first<Row>();
  return (row ? Object.values(row)[0] : 0) as T;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  perPage: number;
  pages: number;
}

/** Paginate a SELECT. `countSql` must return one number for the same filters. */
export async function paginate<T>(db: D1Database, sql: string, countSql: string, params: unknown[], page: number, perPage: number): Promise<Page<T>> {
  const total = Number(await scalar(db, countSql, ...params)) || 0;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(Math.max(1, page || 1), pages);
  const items = await all<T>(db, `${sql} LIMIT ? OFFSET ?`, ...params, perPage, (current - 1) * perPage);
  return { items, total, page: current, perPage, pages };
}

/** Escape LIKE wildcards; use with `ESCAPE '\\'`. */
export const likeTerm = (q: string) => `%${q.toLowerCase().slice(0, 80).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

/** Returns an INSERT statement so callers can include it in an atomic batch. */
export function audit(db: D1Database, actor: { id: number; email: string } | null, action: string,
  targetType = '', targetId: number | null = null, detail = ''): D1PreparedStatement {
  return db
    .prepare('INSERT INTO audit_logs (actor_id, actor_email, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(actor?.id ?? null, actor?.email ?? 'system', action, targetType, targetId, detail.slice(0, 300), nowIso());
}
