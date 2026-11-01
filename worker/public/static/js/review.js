import { categoriesOf, feedbackProblem, reviewProblem, routeForRating, validReviewUrl } from './review-core.mjs?v=3.0.0';

const config = JSON.parse(document.getElementById('rv-config').textContent || '{}');
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const PAGE = 6;
const suggestions = Array.isArray(config.suggestions) ? config.suggestions : [];
const state = { rating: 0, lang: config.lang || 'en', category: '__all', showAll: false, selected: -1 };
const t = (key) => config.strings?.[state.lang]?.[key] ?? config.strings?.en?.[key] ?? key;
const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="/static/icons.svg?v=3.0.0#${name}"></use></svg>`;

function toast(message) {
  const region = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = icon('circle-check');
  const span = document.createElement('span');
  span.textContent = message;
  el.append(span);
  region.append(el);
  setTimeout(() => el.remove(), 4000);
}

// ---------------------------------------------------------------- language

function applyLang(lang) {
  state.lang = lang;
  document.documentElement.lang = lang;
  $('#main').lang = lang;
  for (const el of $$('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of $$('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  $$('.rv-star').forEach((b) => b.setAttribute('aria-label', `${b.dataset.rating} / 5, ${t('w' + b.dataset.rating)}`));
  if (state.rating) $('#rv-word').textContent = t('w' + state.rating);
  renderChips();
  renderCards();
}
$('#rv-lang')?.addEventListener('change', (e) => {
  applyLang(e.target.value);
  fetch('/api/lang', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: e.target.value }) }).catch(() => {});
});

// ---------------------------------------------------------------- steps

function show(step, { push = true } = {}) {
  for (const s of $$('[data-step]')) s.hidden = s.dataset.step !== step;
  const active = $(`[data-step="${step}"]`);
  if (push && history.state?.step !== step) history.pushState({ step, rating: state.rating }, '');
  window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  const target = step === 'copied' || step === 'thanks' ? active : active?.querySelector('h1, h2');
  if (target) { target.setAttribute('tabindex', '-1'); target.focus({ preventScroll: true }); }
}
window.addEventListener('popstate', (e) => {
  if (e.state?.rating) paint(e.state.rating);
  show(e.state?.step || 'rate', { push: false });
});

// ---------------------------------------------------------------- rating

const stars = $$('.rv-star');
function paint(n) {
  stars.forEach((b) => b.classList.toggle('lit', Number(b.dataset.rating) <= n));
  $('#rv-word').textContent = n ? t('w' + n) : '';
}
function pick(n) {
  state.rating = n;
  paint(n);
  stars.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.rating) === n)));
  const b = stars[n - 1];
  b.classList.remove('pop');
  void b.offsetWidth;
  b.classList.add('pop');
  for (const el of $$('[data-picked]')) {
    el.innerHTML = Array.from({ length: 5 }, (_, i) => icon('star', i < n ? '' : 'off')).join('');
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', `${n} / 5`);
  }
  resetFeedbackErrors();
  setTimeout(() => show(routeForRating(n)), reduceMotion ? 0 : 320);
}
stars.forEach((b) => {
  const n = Number(b.dataset.rating);
  b.addEventListener('click', () => pick(n));
  b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') paint(n); });
  b.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') paint(state.rating); });
  b.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      stars[Math.min(4, Math.max(0, n - 1 + (e.key === 'ArrowRight' ? 1 : -1)))].focus();
    }
  });
});
$$('[data-go]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.go === 'rate') { state.rating = 0; paint(0); stars.forEach((s) => s.setAttribute('aria-pressed', 'false')); }
  show(b.dataset.go);
}));

// ---------------------------------------------------------------- review ideas

const cardsEl = $('[data-cards]');
const chipsEl = $('[data-chips]');
const textarea = $('#rv-text');

function visible() {
  const list = suggestions.map((s, i) => ({ ...s, index: i })).filter((s) => state.category === '__all' || s.category === state.category);
  return { list: state.showAll ? list : list.slice(0, PAGE), total: list.length };
}

function renderChips() {
  if (!chipsEl) return;
  const cats = categoriesOf(suggestions);
  if (cats.length < 2) { chipsEl.hidden = true; return; }
  chipsEl.hidden = false;
  chipsEl.replaceChildren();
  for (const cat of ['__all', ...cats]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rv-chip';
    b.textContent = cat === '__all' ? t('filterAll') : cat;
    b.setAttribute('aria-pressed', String(state.category === cat));
    b.addEventListener('click', () => { state.category = cat; state.showAll = false; renderChips(); renderCards(); });
    chipsEl.append(b);
  }
}

function select(index, focus = false) {
  state.selected = index;
  textarea.value = suggestions[index].text;
  updateCount();
  hideReviewError();
  for (const el of $$('.rv-card', cardsEl)) {
    const on = Number(el.dataset.index) === index;
    el.setAttribute('aria-checked', String(on));
    el.tabIndex = on ? 0 : -1;
    if (on && focus) el.focus();
  }
}

function renderCards() {
  if (!cardsEl) return;
  cardsEl.replaceChildren();
  const { list, total } = visible();
  list.forEach((s, pos) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rv-card';
    b.setAttribute('role', 'radio');
    b.dataset.index = String(s.index);
    const checked = s.index === state.selected;
    b.setAttribute('aria-checked', String(checked));
    b.tabIndex = checked || (state.selected < 0 && pos === 0) ? 0 : -1;
    b.innerHTML = `<span class="tick">${icon('check')}</span>`;
    const cat = document.createElement('span'); cat.className = 'cat'; cat.textContent = s.category;
    const ttl = document.createElement('span'); ttl.className = 'ttl'; ttl.textContent = s.title;
    const txt = document.createElement('span'); txt.className = 'txt'; txt.textContent = s.text;
    b.append(cat, ttl, txt);
    b.addEventListener('click', () => select(s.index));
    b.addEventListener('keydown', (e) => {
      const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
      if (!(e.key in keys)) return;
      e.preventDefault();
      const items = $$('.rv-card', cardsEl);
      const next = items[(items.indexOf(b) + keys[e.key] + items.length) % items.length];
      select(Number(next.dataset.index), true);
    });
    cardsEl.append(b);
  });
  if (!state.showAll && total > PAGE) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'btn btn-ghost rv-more';
    more.textContent = `${t('showMore')} (${total - PAGE})`;
    more.addEventListener('click', () => { state.showAll = true; renderCards(); });
    cardsEl.append(more);
  }
}

function updateCount() { const c = $('#rv-count'); if (c && textarea) c.textContent = `${textarea.value.length} / 2000`; }
function showReviewError(key) {
  const el = $('[data-review-error]');
  el.innerHTML = icon('circle-alert');
  const span = document.createElement('span');
  span.textContent = t(key);
  el.append(span);
  el.hidden = false;
}
function hideReviewError() { const el = $('[data-review-error]'); if (el) el.hidden = true; }

async function copyText(value) {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    try { await navigator.clipboard.writeText(value); return true; } catch { /* fall back */ }
  }
  const helper = document.createElement('textarea');
  helper.value = value;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.opacity = '0';
  document.body.append(helper);
  helper.select();
  helper.setSelectionRange(0, value.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  helper.remove();
  return ok;
}

async function copyAndOpen() {
  const btn = $('#rv-copy');
  const value = textarea.value.trim();
  if (!validReviewUrl(config.googleReviewUrl)) { showReviewError('noGoogle'); return; }
  const problem = reviewProblem(value, $('#rv-confirm').checked);
  if (problem) {
    showReviewError(problem);
    (problem === 'errConfirm' ? $('#rv-confirm') : textarea).focus();
    return;
  }
  btn.setAttribute('aria-busy', 'true');
  const copied = await copyText(value);
  btn.removeAttribute('aria-busy');
  $('#rv-copied').value = value;
  const w = window.open(config.googleReviewUrl, '_blank');
  if (w) { try { w.opener = null; } catch { /* cross-origin */ } }
  if (!copied) $('#rv-copybox').open = true;
  show('copied');
  toast(copied ? t('copiedToast') : t('errCopy'));
  if (!w) window.location.assign(config.googleReviewUrl);
}

if (textarea) {
  textarea.addEventListener('input', () => { updateCount(); hideReviewError(); });
  $('#rv-copy').addEventListener('click', copyAndOpen);
  $('#rv-confirm').addEventListener('change', hideReviewError);
  $('#rv-copied')?.addEventListener('focus', (e) => e.target.select());
}

// ---------------------------------------------------------------- private feedback

const form = $('#rv-form');
function fieldError(field, key) {
  const err = $(`#fb-${field}-error`);
  const input = $(`#fb-${field}`);
  if (!err || !input) return;
  if (key) {
    err.textContent = t(key);
    err.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', `fb-${field}-error`);
  } else {
    err.hidden = true;
    input.removeAttribute('aria-invalid');
    input.setAttribute('aria-describedby', field === 'message' ? 'fb-message-hint' : '');
  }
}
function resetFeedbackErrors() {
  if (!form) return;
  $('[data-feedback-error]').hidden = true;
  ['message', 'email', 'phone'].forEach((f) => fieldError(f, null));
}

form?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#fb-submit');
  const banner = $('[data-feedback-error]');
  resetFeedbackErrors();
  const message = $('#fb-message').value;
  const email = $('#fb-email').value.trim();
  const phone = $('#fb-phone').value.trim();
  const problem = feedbackProblem(message, email, phone);
  if (problem) { fieldError(problem.field, problem.key); $(`#fb-${problem.field}`).focus(); return; }
  btn.setAttribute('aria-busy', 'true');
  btn.disabled = true;
  try {
    const res = await fetch(config.feedbackEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        rating: state.rating || 1, message, name: $('#fb-name').value, email, phone,
        topics: $$('input[name="topics"]:checked', form).map((i) => i.value),
        website: $('#fb-website').value, token: config.formToken,
      }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload.ok) throw new Error(payload.error || 'Your feedback could not be sent. Please try again.');
    $('[data-reply-note]').hidden = !email;
    form.reset();
    show('thanks');
  } catch (err) {
    banner.innerHTML = icon('circle-alert');
    const span = document.createElement('span');
    span.textContent = err instanceof TypeError ? t('errNetwork') : err.message;
    banner.append(span);
    banner.hidden = false;
  } finally {
    btn.removeAttribute('aria-busy');
    btn.disabled = false;
  }
});
['message', 'email', 'phone'].forEach((f) => $(`#fb-${f}`)?.addEventListener('input', () => fieldError(f, null)));

// ---------------------------------------------------------------- misc

for (const img of $$('img[data-fallback]')) {
  const fb = () => { img.parentElement.textContent = img.dataset.fallback; };
  if (img.complete && img.naturalWidth === 0) fb();
  else img.addEventListener('error', fb, { once: true });
}

renderChips();
renderCards();
history.replaceState({ step: 'rate' }, '');
