/* ReviewScan admin & owner UI. Progressive enhancement: every page works without JS. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  function toast(message) {
    const region = $('#toasts');
    if (!region) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.innerHTML = '<svg class="icon" aria-hidden="true"><use href="/static/icons.svg#circle-check"></use></svg>';
    const span = document.createElement('span');
    span.textContent = message;
    el.append(span);
    region.append(el);
    setTimeout(() => el.remove(), 3200);
  }

  // ---- mobile navigation
  const shell = $('#shell');
  const toggle = $('[data-nav-toggle]');
  function setNav(open) {
    if (!shell || !toggle) return;
    shell.classList.toggle('nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    if (open) $('#sidebar a')?.focus();
  }
  toggle?.addEventListener('click', () => setNav(!shell.classList.contains('nav-open')));
  $$('[data-nav-close]').forEach((el) => el.addEventListener('click', () => setNav(false)));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && shell?.classList.contains('nav-open')) { setNav(false); toggle.focus(); }
  });

  // ---- copy to clipboard
  async function copy(value) {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      try { await navigator.clipboard.writeText(value); return true; } catch { /* fallback */ }
    }
    const t = document.createElement('textarea');
    t.value = value; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.append(t); t.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    t.remove();
    return ok;
  }
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-copy]');
    if (!btn) return;
    const ok = await copy(btn.dataset.copy);
    toast(ok ? (btn.dataset.copied || 'Copied') : 'Copy failed. Select the link and copy it manually.');
  });

  // ---- notices fade after a while (still announced)
  $$('[data-autodismiss]').forEach((el) => setTimeout(() => { el.hidden = true; }, 8000));

  // ---- confirmation dialog for destructive forms
  const dialog = $('#confirm-dialog');
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement) || !form.dataset.confirm || form.dataset.confirmed) return;
    if (!dialog?.showModal) { if (!window.confirm(form.dataset.confirm)) e.preventDefault(); return; }
    e.preventDefault();
    $('#confirm-text').textContent = form.dataset.confirm;
    const ok = $('#confirm-ok');
    ok.textContent = form.dataset.confirmLabel || 'Confirm';
    ok.className = 'btn ' + (/delete|remove|deactivate/i.test(ok.textContent) ? 'btn-danger-solid' : 'btn-primary');
    dialog.returnValue = '';
    dialog.showModal();
    dialog.addEventListener('close', function onClose() {
      dialog.removeEventListener('close', onClose);
      if (dialog.returnValue === 'ok') { form.dataset.confirmed = '1'; form.requestSubmit ? form.requestSubmit() : form.submit(); }
    });
  });

  // ---- generic dialogs
  $$('[data-open-dialog]').forEach((b) => b.addEventListener('click', () => {
    const d = document.getElementById(b.dataset.openDialog);
    d?.showModal();
    d?.querySelector('input:not([type=hidden])')?.focus();
  }));
  $$('[data-close-dialog]').forEach((b) => b.addEventListener('click', () => b.closest('dialog')?.close()));
  $$('[data-match]').forEach((input) => {
    const target = input.closest('form').querySelector('[data-match-target]');
    input.addEventListener('input', () => { target.disabled = input.value.trim() !== input.dataset.match; });
  });

  // ---- loading state on submit (forms are not double-submitted)
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (e.defaultPrevented || !form.matches('[data-busy-on-submit]')) return;
    const btn = e.submitter || form.querySelector('button[type=submit], button:not([type])');
    if (btn) { setTimeout(() => { btn.setAttribute('aria-busy', 'true'); }, 0); }
  });

  // ---- auto-submit filter selects
  $$('form[data-autosubmit] select').forEach((s) => s.addEventListener('change', () => s.form.submit()));

  // ---- unsaved changes guard
  $$('form[data-dirty-guard]').forEach((form) => {
    const note = $('[data-dirty-note]', form);
    const snapshot = () => new URLSearchParams(new FormData(form)).toString();
    let initial = snapshot();
    let submitting = false;
    const check = () => { const dirty = snapshot() !== initial; if (note) note.hidden = !dirty; return dirty; };
    form.addEventListener('input', check);
    form.addEventListener('change', check);
    form.addEventListener('submit', () => { submitting = true; });
    form.addEventListener('rs:changed', check);
    window.addEventListener('beforeunload', (e) => {
      if (!submitting && check()) { e.preventDefault(); e.returnValue = ''; }
    });
    // A server-side validation error re-renders with posted values: treat as dirty.
    if ($('.alert-error')) { initial = ''; check(); }
  });

  // ---- business form: slug, colour, logo and live preview
  const nameInput = $('#name');
  const slugInput = $('[data-slug-input]');
  const slugStatus = $('#slug-status');
  if (slugInput) {
    let slugTouched = slugInput.value.length > 0;
    let timer;
    const slugify = (v) => v.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 80).replace(/-+$/, '');
    const setStatus = (cls, text) => {
      slugStatus.className = 'slug-status ' + cls;
      slugStatus.textContent = text;
    };
    async function check(slug) {
      if (!slug) { setStatus('', ''); return; }
      try {
        const r = await fetch('/admin/api/slug?slug=' + encodeURIComponent(slug), { headers: { Accept: 'application/json' } });
        const data = await r.json();
        if (slugInput.value !== slug) return;
        if (!data.valid) setStatus('bad', 'Use lowercase letters, numbers and single hyphens (not a reserved word).');
        else if (data.available) setStatus('ok', `Available: /r/${slug}`);
        else setStatus('bad', `Already taken. Try “${data.suggestion}”.`);
      } catch { setStatus('', ''); }
    }
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => check(slugInput.value), 250); };
    nameInput?.addEventListener('input', () => {
      if (slugTouched) return;
      slugInput.value = slugify(nameInput.value);
      schedule();
    });
    slugInput.addEventListener('input', () => {
      slugTouched = slugInput.value.length > 0;
      const cleaned = slugInput.value.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-{2,}/g, '-');
      if (cleaned !== slugInput.value) slugInput.value = cleaned;
      schedule();
    });
    if (slugInput.value) schedule();
  }

  const preview = $('#preview');
  if (preview) {
    const accent = $('#accent');
    const picker = $('#accent-picker');
    const mono = $('#preview-mono');
    const logoInput = $('#logo_url');
    const logoErr = $('#logo-load-error');
    const valid = (v) => /^#[0-9a-fA-F]{6}$/.test(v);
    const applyAccent = (v) => { if (valid(v)) preview.style.setProperty('--brand', v); };
    picker?.addEventListener('input', () => { accent.value = picker.value.toUpperCase(); applyAccent(picker.value); accent.form.dispatchEvent(new Event('rs:changed')); });
    accent?.addEventListener('input', () => { if (valid(accent.value)) { picker.value = accent.value; applyAccent(accent.value); } });
    applyAccent(accent?.value || '');
    const text = (sel, v, fallback) => { const el = $(sel); if (el) el.textContent = v || fallback; };
    $('#name')?.addEventListener('input', (e) => {
      text('#preview-name', e.target.value, 'Business name');
      if (!logoInput.value) mono.textContent = (e.target.value.trim()[0] || 'B').toUpperCase();
    });
    $('#location')?.addEventListener('input', (e) => text('#preview-location', e.target.value, ''));
    $('#welcome_message')?.addEventListener('input', (e) => text('#preview-welcome', e.target.value, 'How was your visit?'));
    let logoTimer;
    const showLogo = () => {
      const url = logoInput.value.trim();
      logoErr.hidden = true;
      if (!/^https:\/\/[^\s]+\.[^\s]+/.test(url)) { mono.textContent = ($('#name').value.trim()[0] || 'B').toUpperCase(); return; }
      const img = new Image();
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => { mono.replaceChildren(img); };
      img.onerror = () => { logoErr.hidden = false; mono.textContent = ($('#name').value.trim()[0] || 'B').toUpperCase(); };
      img.src = url;
    };
    logoInput?.addEventListener('input', () => { clearTimeout(logoTimer); logoTimer = setTimeout(showLogo, 400); });
    if (logoInput?.value) showLogo();
  }

  // ---- suggestions editor
  const list = $('#sugg-list');
  if (list) {
    const tpl = $('#sugg-template');
    const counter = $('[data-sugg-count]');
    const form = list.closest('form');
    const renumber = () => {
      const items = $$('[data-sugg]', list);
      items.forEach((li, i) => { $('[data-num]', li).textContent = String(i + 1); });
      if (counter) counter.textContent = `${items.length} of 30`;
      $('[data-add-sugg]').disabled = items.length >= 30;
      form.dispatchEvent(new Event('rs:changed'));
    };
    $('[data-add-sugg]').addEventListener('click', () => {
      const node = tpl.content.firstElementChild.cloneNode(true);
      list.append(node);
      renumber();
      $('input[name=title]', node).focus();
    });
    list.addEventListener('click', (e) => {
      const item = e.target.closest('[data-sugg]');
      if (!item) return;
      if (e.target.closest('[data-remove]')) {
        if ($$('[data-sugg]', list).length <= 1) { toast('Keep at least one suggestion.'); return; }
        const next = item.nextElementSibling || item.previousElementSibling;
        item.remove();
        renumber();
        $('input', next)?.focus();
      }
      const move = e.target.closest('[data-move]');
      if (move) {
        const dir = Number(move.dataset.move);
        const sibling = dir < 0 ? item.previousElementSibling : item.nextElementSibling;
        if (!sibling) return;
        dir < 0 ? sibling.before(item) : sibling.after(item);
        renumber();
        move.focus();
      }
    });
    renumber();
  }

  // ---- broken logo fallback
  for (const img of $$('img[data-fallback]')) {
    const fallback = () => { img.parentElement.textContent = img.dataset.fallback; };
    if (img.complete && img.naturalWidth === 0) fallback();
    else img.addEventListener('error', fallback, { once: true });
  }
})();
