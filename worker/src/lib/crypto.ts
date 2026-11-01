/** Web Crypto helpers: tokens, hashing, HMAC and PBKDF2 password hashes. */

const enc = new TextEncoder();

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(value: string): Uint8Array {
  const s = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function randomHex(bytes = 24): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const hmacKeys = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string): Promise<CryptoKey> {
  let key = hmacKeys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    hmacKeys.set(secret, key);
  }
  return key;
}

export async function hmac(secret: string, data: string): Promise<string> {
  return b64url(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(data)));
}

/** Secret-keyed one-way hash for IPs and emails used in throttling. */
export async function keyedHash(secret: string, value: string): Promise<string> {
  return (await hmac(secret, value)).slice(0, 43);
}

// ---------------------------------------------------------------- form tokens

export async function signFormToken(secret: string, scope: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string> {
  return `${nowSeconds}.${(await hmac(secret, `${scope}|${nowSeconds}`)).slice(0, 24)}`;
}

/** Returns the token's age in seconds, or null when invalid. */
export async function formTokenAge(secret: string, scope: string, token: string, nowSeconds = Date.now() / 1000): Promise<number | null> {
  const [ts, mac] = (token || '').split('.');
  if (!ts || !mac || !/^\d{9,11}$/.test(ts)) return null;
  const expected = (await hmac(secret, `${scope}|${ts}`)).slice(0, 24);
  if (!safeEqual(expected, mac)) return null;
  return nowSeconds - Number(ts);
}

// ---------------------------------------------------------------- passwords

export const MIN_PASSWORD_LENGTH = 12;

export function passwordProblem(password: string, email = ''): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > 256) return 'Password must be 256 characters or fewer.';
  if (new Set(password).size < 5) return 'Password is too repetitive. Use a longer, varied passphrase.';
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 4 && password.toLowerCase().includes(local)) return 'Password must not contain your email name.';
  return null;
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

/** Format: pbkdf2_sha256$<iterations>$<salt>$<hash> (iterations stored per hash so it can be tuned later). */
export async function hashPassword(password: string, iterations: number): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2_sha256$${iterations}$${b64url(salt)}$${b64url(await pbkdf2(password, salt, iterations))}`;
}

// Pre-computed so unknown-email logins cost the same as real ones.
const DUMMY_HASH = 'pbkdf2_sha256$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export async function verifyPassword(stored: string | null | undefined, attempt: string): Promise<boolean> {
  const parts = (stored || DUMMY_HASH).split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1000 || iterations > 100_000) return false;
  try {
    const derived = b64url(await pbkdf2(attempt.slice(0, 256), fromB64url(parts[2]), iterations));
    return Boolean(stored) && safeEqual(derived, parts[3]);
  } catch {
    return false;
  }
}
