// Pure helpers for the customer review page (unit-tested in tests/js).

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

/** 4–5 stars → Google review helper; 1–3 → private feedback (Google stays available). */
export function routeForRating(rating) {
  return rating >= 4 ? 'review' : 'feedback';
}

export function categoriesOf(suggestions) {
  const seen = [];
  for (const s of suggestions) if (s.category && !seen.includes(s.category)) seen.push(s.category);
  return seen;
}

export function reviewProblem(text, confirmed) {
  const value = (text || '').trim();
  if (value.length < 15) return 'Choose a suggestion or write at least a short sentence (15 characters).';
  if (hasPlaceholders(value)) return 'Remove the bracketed placeholder text before posting.';
  if (!confirmed) return 'Tick the box to confirm this describes your own experience.';
  return null;
}

export function feedbackProblem(message, email) {
  if ((message || '').trim().length < 10) return { field: 'message', text: 'Write at least 10 characters so the team understands what happened.' };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return { field: 'email', text: 'Enter a valid email address, or leave it empty.' };
  return null;
}
