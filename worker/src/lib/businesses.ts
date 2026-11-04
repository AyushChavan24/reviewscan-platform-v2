/** Business form parsing, slug uniqueness and search. */
import type { Business } from '../types';
import { first } from './db';
import { HEALTHCARE_BUSINESS_TYPES, INDUSTRIES } from './suggestions';
import { RESERVED_SLUGS, googleReviewUrlOk, hexOk, httpsUrlOk, normalizeEmail, oneLine, slugOk, slugify } from './validate';

export const BUSINESS_FIELDS = ['name', 'slug', 'industry', 'business_type', 'location', 'website', 'google_review_url', 'owner_email', 'logo_url', 'accent', 'welcome_message'] as const;

export interface BusinessValues {
  name: string;
  slug: string;
  industry: string;
  business_type: string;
  location: string;
  website: string;
  google_review_url: string;
  owner_email: string;
  logo_url: string;
  accent: string;
  welcome_message: string;
  active: boolean;
  monthly_ai_allowance: number;
}

export async function slugTaken(db: D1Database, slug: string, excludeId = 0): Promise<boolean> {
  return Boolean(await first(db, 'SELECT id FROM businesses WHERE slug = ? AND id != ?', slug, excludeId));
}

export async function uniqueSlug(db: D1Database, base: string, excludeId = 0): Promise<string> {
  let root = slugify(base) || 'business';
  if (RESERVED_SLUGS.has(root)) root = `${root}-reviews`;
  if (root.length < 2) root = `${root}-business`;
  let candidate = root;
  for (let n = 2; await slugTaken(db, candidate, excludeId); n++) {
    const suffix = `-${n}`;
    candidate = root.slice(0, 80 - suffix.length) + suffix;
  }
  return candidate;
}

export async function parseBusinessForm(db: D1Database, form: Record<string, unknown>, existing?: Business) {
  const get = (k: string) => String(form[k] ?? '').trim();
  const v: BusinessValues = {
    name: oneLine(get('name'), 200),
    slug: get('slug').toLowerCase(),
    industry: get('industry') || 'general',
    business_type: get('business_type'),
    location: oneLine(get('location'), 120),
    website: get('website'),
    google_review_url: get('google_review_url'),
    owner_email: get('owner_email').toLowerCase(),
    logo_url: get('logo_url'),
    accent: get('accent') || '#5036F5',
    welcome_message: oneLine(get('welcome_message'), 400),
    active: ['on', 'true', '1'].includes(get('active')),
    monthly_ai_allowance: Number.parseInt(get('monthly_ai_allowance') || '150', 10),
  };
  const e: Record<string, string> = {};
  if (v.name.length < 2 || v.name.length > 120) e.name = 'Enter the business name (2–120 characters).';
  if (existing) {
    v.slug = existing.slug; // printed in QR codes: permanent
  } else if (!slugOk(v.slug)) {
    e.slug = 'Use 2–80 lowercase letters, numbers and single hyphens.';
  } else if (RESERVED_SLUGS.has(v.slug)) {
    e.slug = 'This word is reserved. Choose a different address.';
  } else if (await slugTaken(db, v.slug)) {
    e.slug = `This address is already used. Try “${await uniqueSlug(db, v.slug)}”.`;
  }
  if (v.google_review_url && !googleReviewUrlOk(v.google_review_url)) {
    e.google_review_url = 'Paste the official https:// link from Google Business Profile (g.page, google.com or maps.app.goo.gl).';
  }
  if (!httpsUrlOk(v.website)) e.website = 'Enter a full https:// address, or leave it empty.';
  if (!httpsUrlOk(v.logo_url)) e.logo_url = 'Enter an https:// image address, or leave it empty.';
  if (v.owner_email) {
    const email = normalizeEmail(v.owner_email);
    if (email) v.owner_email = email.toLowerCase();
    else e.owner_email = 'Enter a valid email address for notifications.';
  }
  if (!hexOk(v.accent)) e.accent = 'Use a six-digit hex colour such as #5036F5.';
  else v.accent = v.accent.toUpperCase();
  if (!(v.industry in INDUSTRIES)) e.industry = 'Choose an industry from the list.';
  if (v.industry === 'healthcare') {
    if (!(v.business_type in HEALTHCARE_BUSINESS_TYPES)) e.business_type = 'Choose a healthcare business type from the list.';
  } else {
    v.business_type = '';
  }
  if (v.welcome_message.length > 200) e.welcome_message = 'Keep the welcome message under 200 characters.';
  if (!Number.isInteger(v.monthly_ai_allowance) || v.monthly_ai_allowance < 0 || v.monthly_ai_allowance > 10000) {
    e.monthly_ai_allowance = 'Enter a monthly AI allowance from 0 to 10,000.';
  }
  return { values: v, errors: e, ok: Object.keys(e).length === 0 };
}
