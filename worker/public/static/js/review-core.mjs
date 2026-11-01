// Pure helpers for the customer review page (unit-tested with node --test).

const GOOGLE_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'g.page', 'g.co'];

export function validReviewUrl(value) {
  try {
    const u = new URL(value);
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    return host === 'google.com' || host.endsWith('.google.com') || GOOGLE_HOSTS.includes(host);
  } catch {
    return false;
  }
}

export function hasPlaceholders(text) {
  return /\[[^\]]*\]|\{[^}]*\}|<[^>]*>/.test(text);
}

/** 4–5 stars → Google review helper; 1–3 → private feedback. Google stays available for every rating. */
export function routeForRating(rating) {
  return rating >= 4 ? 'review' : 'feedback';
}

export function categoriesOf(suggestions) {
  const seen = [];
  for (const s of suggestions) if (s.category && !seen.includes(s.category)) seen.push(s.category);
  return seen;
}

/** Returns an i18n key describing the problem, or null. */
export function reviewProblem(text, confirmed) {
  const value = (text || '').trim();
  if (value.length < 15) return 'errChoose';
  if (hasPlaceholders(value)) return 'errPlaceholder';
  if (!confirmed) return 'errConfirm';
  return null;
}

export function feedbackProblem(message, email, phone) {
  if ((message || '').trim().length < 10) return { field: 'message', key: 'errMessage' };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return { field: 'email', key: 'errEmail' };
  if (phone && !(/^\+?[0-9 ()-]{7,20}$/.test(phone.trim()) && (phone.match(/\d/g) || []).length >= 7)) return { field: 'phone', key: 'errPhone' };
  return null;
}
