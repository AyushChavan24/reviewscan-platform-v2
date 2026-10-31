import { validReviewUrl, routeForRating, categoriesOf, reviewProblem, feedbackProblem } from './review-core.mjs';

const config = JSON.parse(document.getElementById('review-config').textContent || '{}');
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const ICONS = document.querySelector('link[rel="stylesheet"][href*="review.css"]')?.href.split('?v=')[1] || '';
const starIcon = (on) => `<svg class="icon ${on ? '' : 'off'}" aria-hidden="true" focusable="false"><use href="/static/icons.svg?v=${ICONS}#star"></use></svg>`;
const PAGE = 6;

const state = { rating: 0, step: 'rate', category: 'All', showAll: false, selected: -1 };
const suggestions = Array.isArray(config.suggestions) ? config.suggestions : [];
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function toast(message) {
  const region = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  region.append(el);
  setTimeout(() => el.remove(), 4200);
}

// ---------------------------------------------------------------- steps

function show(step, { push = true, focus = true } = {}) {
  state.step = step;
  for (const section of $$('[data-step]')) section.hidden = section.dataset.step !== step;
  const active = $(`[data-step="${step}"]`);
  if (push && history.state?.step !== step) history.pushState({ step, rating: state.rating }, '');
  window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  if (focus && active) {
    const heading = active.querySelector('h1, h2');
    (step === 'copied' || step === 'thanks' ? active : heading)?.setAttribute('tabindex', '-1');
    (step === 'copied' || step === 'thanks' ? active : heading)?.focus({ preventScroll: true });
  }
}

window.addEventListener('popstate', (e) => {
  const step = e.state?.step || 'rate';
  if (e.state?.rating) paintStars(e.state.rating);
  show(step, { push: false });
});

// ---------------------------------------------------------------- rating

const starButtons = $$('.rv-star');

function paintStars(n) {
  starButtons.forEach((b) => b.classList.toggle('is-lit', Number(b.dataset.rating) <= n));
  const word = starButtons[n - 1]?.dataset.word || '';
  $('#star-word').textContent = n ? word : ' ';
}

function pick(n) {
  state.rating = n;
  paintStars(n);
  starButtons.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.rating) === n)));
  const picked = starButtons[n - 1];
  picked.classList.remove('is-picked');
  void picked.offsetWidth;
  picked.classList.add('is-picked');
  const label = `You rated ${n} out of 5`;
  for (const el of $$('[data-picked]')) {
    el.innerHTML = Array.from({ length: 5 }, (_, i) => starIcon(i < n)).join('');
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', label);
  }
  resetFeedbackForm();
  setTimeout(() => show(routeForRating(n)), reduceMotion ? 0 : 260);
}

starButtons.forEach((button) => {
  const n = Number(button.dataset.rating);
  button.addEventListener('click', () => pick(n));
  button.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') paintStars(n); });
  button.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') paintStars(state.rating); });
  button.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = Math.min(5, Math.max(1, n + (e.key === 'ArrowRight' ? 1 : -1)));
      starButtons[next - 1].focus();
    }
  });
});

$$('[data-go]').forEach((b) => b.addEventListener('click', () => {
  const step = b.dataset.go;
  if (step === 'rate') { state.rating = 0; paintStars(0); }
  show(step);
}));

// ---------------------------------------------------------------- suggestions

const optionsEl = $('[data-options]');
const chipsEl = $('[data-chips]');
const textarea = $('#review-text');

function visibleSuggestions() {
  const list = suggestions.map((s, i) => ({ ...s, index: i }))
    .filter((s) => state.category === 'All' || s.category === state.category);
  return state.showAll ? list : list.slice(0, PAGE);
}

function renderChips() {
  if (!chipsEl) return;
  const cats = categoriesOf(suggestions);
  if (cats.length < 2) { chipsEl.hidden = true; return; }
  chipsEl.hidden = false;
  chipsEl.replaceChildren();
  for (const cat of ['All', ...cats]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rv-chip';
    b.textContent = cat;
    b.setAttribute('aria-pressed', String(state.category === cat));
    b.addEventListener('click', () => { state.category = cat; state.showAll = false; renderChips(); renderOptions(); });
    chipsEl.append(b);
  }
}

function selectOption(index, { focus = false } = {}) {
  state.selected = index;
  textarea.value = suggestions[index].text;
  updateCount();
  hideReviewError();
  for (const el of $$('.rv-option', optionsEl)) {
    const on = Number(el.dataset.index) === index;
    el.setAttribute('aria-checked', String(on));
    el.tabIndex = on ? 0 : -1;
    if (on && focus) el.focus();
  }
}

function renderOptions() {
  if (!optionsEl) return;
  optionsEl.replaceChildren();
  const list = visibleSuggestions();
  list.forEach((s, pos) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rv-option';
    b.setAttribute('role', 'radio');
    b.dataset.index = String(s.index);
    const checked = s.index === state.selected;
    b.setAttribute('aria-checked', String(checked));
    b.tabIndex = checked || (state.selected < 0 && pos === 0) ? 0 : -1;
    const radio = document.createElement('span');
    radio.className = 'radio';
    radio.setAttribute('aria-hidden', 'true');
    const body = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = s.title;
    const text = document.createElement('span');
    text.className = 'text';
    text.textContent = s.text;
    body.append(title, text);
    b.append(radio, body);
    b.addEventListener('click', () => selectOption(s.index));
    b.addEventListener('keydown', (e) => {
      const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
      if (!(e.key in keys)) return;
      e.preventDefault();
      const items = $$('.rv-option', optionsEl);
      const at = items.indexOf(b);
      const next = items[(at + keys[e.key] + items.length) % items.length];
      selectOption(Number(next.dataset.index), { focus: true });
    });
    optionsEl.append(b);
  });
  const total = suggestions.filter((s) => state.category === 'All' || s.category === state.category).length;
  if (!state.showAll && total > PAGE) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'btn btn-ghost rv-more';
    more.textContent = `Show ${total - PAGE} more`;
    more.addEventListener('click', () => { state.showAll = true; renderOptions(); });
    optionsEl.append(more);
  }
  if (!list.length) {
    const p = document.createElement('p');
    p.className = 'rv-help';
    p.textContent = 'Write your review in your own words below.';
    optionsEl.append(p);
  }
}

function updateCount() {
  const c = $('#review-count');
  if (c) c.textContent = `${textarea.value.length} / 2000`;
}

function showReviewError(msg) {
  const el = $('[data-review-error]');
  el.textContent = msg;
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

function openGoogle() {
  const w = window.open(config.googleReviewUrl, '_blank');
  if (w) { try { w.opener = null; } catch { /* cross-origin */ } return true; }
  return false;
}

async function copyAndPost() {
  const button = $('#copy-post');
  const value = textarea.value.trim();
  if (!validReviewUrl(config.googleReviewUrl)) { showReviewError("This business's Google link isn't set up correctly. You can still send private feedback."); return; }
  const problem = reviewProblem(value, $('#confirm-true').checked);
  if (problem) {
    showReviewError(problem);
    (problem.includes('Tick') ? $('#confirm-true') : textarea).focus();
    return;
  }
  button.setAttribute('aria-busy', 'true');
  const copied = await copyText(value);
  button.removeAttribute('aria-busy');
  if (!copied) {
    showReviewError("Your browser blocked copying. Press and hold the text to copy it, then use 'Write my own on Google'.");
    textarea.focus();
    textarea.select();
    return;
  }
  $('[data-copied-text]').textContent = value;
  const opened = openGoogle();
  show('copied');
  toast('Review copied. Paste it on Google.');
  if (!opened) window.location.assign(config.googleReviewUrl);
}

if (textarea) {
  textarea.addEventListener('input', () => {
    updateCount();
    hideReviewError();
  });
  $('#copy-post').addEventListener('click', copyAndPost);
  $('#confirm-true').addEventListener('change', hideReviewError);
}

// ---------------------------------------------------------------- private feedback

const form = $('#feedback-form');

function setFieldError(id, text) {
  const err = $(`#fb-${id}-error`);
  const input = $(`#fb-${id}`);
  if (!err || !input) return;
  if (text) {
    err.textContent = text;
    err.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', `fb-${id}-error`);
  } else {
    err.hidden = true;
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
    if (id === 'message') input.setAttribute('aria-describedby', 'fb-message-hint');
  }
}

function resetFeedbackForm() {
  if (!form) return;
  $('[data-feedback-error]').hidden = true;
  setFieldError('message', null);
  setFieldError('email', null);
}

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#fb-submit');
  const banner = $('[data-feedback-error]');
  banner.hidden = true;
  setFieldError('message', null);
  setFieldError('email', null);
  const message = $('#fb-message').value;
  const email = $('#fb-email').value.trim();
  const problem = feedbackProblem(message, email);
  if (problem) { setFieldError(problem.field, problem.text); $(`#fb-${problem.field}`).focus(); return; }
  button.setAttribute('aria-busy', 'true');
  button.disabled = true;
  try {
    const response = await fetch(config.feedbackEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        rating: state.rating || 1, message, name: $('#fb-name').value, email,
        website: $('#fb-website').value, token: config.formToken,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'Your feedback could not be sent. Please try again.');
    $('[data-reply-note]').hidden = !email;
    form.reset();
    show('thanks');
  } catch (err) {
    banner.textContent = err instanceof TypeError
      ? "Couldn't reach the server. Check your connection and try again. Your message is still here."
      : err.message;
    banner.hidden = false;
    banner.focus?.();
  } finally {
    button.removeAttribute('aria-busy');
    button.disabled = false;
  }
});
$('#fb-message')?.addEventListener('input', () => setFieldError('message', null));
$('#fb-email')?.addEventListener('input', () => setFieldError('email', null));

// ---------------------------------------------------------------- misc

for (const img of $$('img[data-fallback]')) {
  const fallback = () => { img.parentElement.textContent = img.dataset.fallback; };
  if (img.complete && img.naturalWidth === 0) fallback();
  else img.addEventListener('error', fallback, { once: true });
}

renderChips();
renderOptions();
history.replaceState({ step: 'rate' }, '');
