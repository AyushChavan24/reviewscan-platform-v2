/** Input validators (ported from the V2 Python implementation). */

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const GOOGLE_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'g.page', 'g.co'];
export const RESERVED_SLUGS = new Set(['admin', 'api', 'static', 'login', 'logout', 'dashboard', 'healthz', 'readyz', 'app', 'new', 'setup', 'owner']);
export const PLACEHOLDER_RE = /[\[\]{}<>]/;
const SPECIAL_TLDS = new Set(['test', 'example', 'invalid', 'localhost', 'local']);

export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .replace(/-{2,}/g, '-')
    .slice(0, 80)
    .replace(/-+$/, '');
}

export const slugOk = (v: string) => SLUG_RE.test(v) && v.length >= 2 && v.length <= 80;
export const hexOk = (v: string) => HEX_RE.test(v);
export const safeHex = (v: string | null | undefined, fallback = '#5036F5') => (v && hexOk(v) ? v.toUpperCase() : fallback);

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** Empty, or an https URL with a dotted host and no credentials. */
export function httpsUrlOk(value: string): boolean {
  if (!value) return true;
  if (value.length > 500 || /\s/.test(value)) return false;
  const u = parseUrl(value);
  return !!u && u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password;
}

/** Official Google review destinations only (prevents open-redirect abuse). */
export function googleReviewUrlOk(value: string): boolean {
  if (!value || value.length > 900 || /\s/.test(value)) return false;
  const u = parseUrl(value);
  if (!u || u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const host = u.hostname.toLowerCase();
  return host === 'google.com' || host.endsWith('.google.com') || GOOGLE_HOSTS.includes(host);
}

export function safeNextPath(value: string | null | undefined, fallback = '/dashboard'): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  if (/[\x00-\x1f]/.test(value)) return fallback;
  return value;
}

/** Practical email validation; returns the normalised address or null. */
export function normalizeEmail(value: string, { allowSpecialUse = false } = {}): string | null {
  const v = value.trim();
  if (!v || v.length > 254) return null;
  const m = /^([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64})@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)$/.exec(v);
  if (!m) return null;
  const [, local, domain] = m;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  const labels = domain.toLowerCase().split('.');
  if (labels.some((l) => !l || l.length > 63 || l.startsWith('-') || l.endsWith('-'))) return null;
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,}$/.test(tld) && !/^xn--/.test(tld)) return null;
  if (!allowSpecialUse && SPECIAL_TLDS.has(tld)) return null;
  return `${local}@${labels.join('.')}`;
}

export function cleanText(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .trim()
    .slice(0, max);
}

export function oneLine(value: unknown, max: number): string {
  return cleanText(value, max * 2).split(/\s+/).filter(Boolean).join(' ').slice(0, max);
}

export function cleanPhone(value: unknown): string | null {
  const v = oneLine(value, 30);
  if (!v) return '';
  return /^\+?[0-9 ()-]{7,20}$/.test(v) && (v.match(/\d/g) || []).length >= 7 ? v : null;
}
