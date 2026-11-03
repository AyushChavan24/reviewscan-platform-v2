const config = JSON.parse(document.getElementById('rv-config')?.textContent || '{}');
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const words = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
const state = { rating: 0, tags: new Set(), generated: false, approved: '' };

function show(step) {
  $$('[data-step]').forEach((el) => { el.hidden = el.dataset.step !== step; });
  const active = $(`[data-step="${step}"]`);
  scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  const heading = active?.querySelector('h1,h2');
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
}

function error(el, message = '') { el.textContent = message; el.hidden = !message; }
function paintRating() {
  $$('.rv-star').forEach((button) => {
    const n = Number(button.dataset.rating);
    button.classList.toggle('lit', n <= state.rating);
    button.setAttribute('aria-checked', String(n === state.rating));
  });
  $('#rv-word').textContent = words[state.rating];
  $('#rv-rate-continue').disabled = !state.rating;
  $$('[data-picked]').forEach((el) => { el.textContent = `${'★'.repeat(state.rating)}${'☆'.repeat(5 - state.rating)}  ${state.rating} out of 5`; el.setAttribute('aria-label', `${state.rating} out of 5 stars`); });
}

$$('.rv-star').forEach((button) => button.addEventListener('click', () => { state.rating = Number(button.dataset.rating); paintRating(); }));
$$('.rv-star').forEach((button, index, stars) => button.addEventListener('keydown', (event) => {
  if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
  const next = stars[(index + delta + stars.length) % stars.length];
  next.focus(); state.rating = Number(next.dataset.rating); paintRating();
}));
$('#rv-rate-continue')?.addEventListener('click', () => state.rating && show('tags'));

$$('.rv-tag').forEach((button) => button.addEventListener('click', () => {
  const tag = button.dataset.tag;
  if (state.tags.has(tag)) state.tags.delete(tag); else state.tags.add(tag);
  button.classList.toggle('selected', state.tags.has(tag));
  button.setAttribute('aria-pressed', String(state.tags.has(tag)));
  $('#rv-detail-count').textContent = `${state.tags.size} detail${state.tags.size === 1 ? '' : 's'} selected`;
}));

async function generate(regenerate = false) {
  const comments = $('#rv-comments').value.trim();
  if (state.tags.size < 2 && comments.length < 12) {
    error($('#rv-generate-error'), 'Select at least two details, or add a short comment about your experience.');
    $('#rv-generate-error').focus?.();
    return;
  }
  const button = regenerate ? $('#rv-regenerate') : $('#rv-generate');
  const previous = button.innerHTML;
  button.disabled = true;
  button.textContent = regenerate ? 'Regenerating…' : 'Writing your draft…';
  error($('#rv-generate-error')); error($('#rv-preview-error'));
  try {
    const response = await fetch(config.generateEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ rating: state.rating, tags: [...state.tags], comments, length: $('input[name="length"]:checked')?.value || 'short', regenerate, token: config.formToken }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The writing assistant could not create a review.');
    $('#rv-text').value = data.review;
    state.generated = true;
    $('#rv-duplicate-note').hidden = !data.duplicateFallback;
    updateCount();
    show('preview');
  } catch (err) {
    const message = !err?.message || /failed to fetch/i.test(err.message) ? 'The writing assistant could not be reached. Check your connection and try again.' : err.message;
    error(regenerate ? $('#rv-preview-error') : $('#rv-generate-error'), message);
  } finally { button.disabled = false; button.innerHTML = previous; }
}

$('#rv-generate')?.addEventListener('click', () => generate(false));
$('#rv-regenerate')?.addEventListener('click', () => {
  if ($('#rv-text').value.trim() !== state.approved && $('#rv-text').value.trim() && !confirm('Regenerating will replace the text currently in the editor. Continue?')) return;
  generate(true);
});
$('#rv-write-own')?.addEventListener('click', () => { state.generated = false; if (!$('#rv-text').value) $('#rv-text').value = $('#rv-comments').value.trim(); updateCount(); show('preview'); $('#rv-text').focus(); });

function updateCount() { $('#rv-count').textContent = `${$('#rv-text').value.length} / 2000`; }
$('#rv-text')?.addEventListener('input', updateCount);
$('#rv-approve')?.addEventListener('click', () => {
  const text = $('#rv-text').value.trim();
  if (text.length < 10) return error($('#rv-preview-error'), 'Write at least 10 characters before continuing.');
  error($('#rv-preview-error')); state.approved = text; $('#rv-final-text').value = text; show('handoff');
});

async function copyReview() {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('unavailable');
    await navigator.clipboard.writeText(state.approved);
    $('#rv-copy-status').textContent = 'Copied. Open Google, choose your actual star rating, paste the review, and publish it yourself.';
    $('#rv-copy-fallback').hidden = true;
    return true;
  } catch {
    $('#rv-copy-status').textContent = 'Automatic copying was blocked. Select the text below and copy it manually, then open Google.';
    $('#rv-copy-fallback').hidden = false;
    $('#rv-final-text').focus(); $('#rv-final-text').select();
    return false;
  }
}
$('#rv-copy')?.addEventListener('click', copyReview);
$('#rv-copy-open')?.addEventListener('click', async () => {
  const copying = copyReview();
  const opened = config.googleReviewUrl ? window.open(config.googleReviewUrl, '_blank', 'noopener,noreferrer') : null;
  await copying;
  if (!opened && config.googleReviewUrl) $('#rv-open-google')?.focus();
});

$$('[data-go]').forEach((button) => button.addEventListener('click', () => show(button.dataset.go)));
$('.rv-logo img')?.addEventListener('error', (e) => { const p = e.currentTarget.parentElement; p.textContent = e.currentTarget.dataset.fallback || 'R'; });
paintRating();
