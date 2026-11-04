/* ReviewScan admin & owner UI. Progressive enhancement: every page works without JavaScript. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const csrf = () => $('input[name="csrf_token"]')?.value || '';

  function toast(message, isError) {
    const region = $('#toasts');
    if (!region) return;
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' is-error' : '');
    el.setAttribute('role', 'status');
    el.innerHTML = '<svg class="icon" aria-hidden="true"><use href="/static/icons.svg?v=3.0.0#' + (isError ? 'circle-alert' : 'circle-check') + '"></use></svg>';
    const span = document.createElement('span');
    span.textContent = message;
    el.append(span);
    region.append(el);
    setTimeout(() => el.remove(), 3400);
  }

  // ---- local times
  const dtf = new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const df = new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
  for (const t of $$('time[data-local]')) {
    const d = new Date(t.getAttribute('datetime'));
    if (Number.isNaN(d.getTime())) continue;
    t.title = dtf.format(d);
    if (t.dataset.local === 'datetime') t.textContent = dtf.format(d);
    else if (t.dataset.local === 'date') t.textContent = df.format(d);
  }

  // ---- navigation drawer (mobile) and collapsible sidebar (desktop)
  const shell = $('#shell');
  const toggle = $('[data-nav-toggle]');
  const setNav = (open) => {
    if (!shell || !toggle) return;
    shell.classList.toggle('nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    if (open) $('#sidebar a')?.focus();
  };
  toggle?.addEventListener('click', () => setNav(!shell.classList.contains('nav-open')));
  $$('[data-nav-close]').forEach((el) => el.addEventListener('click', () => setNav(false)));
  $('[data-collapse]')?.addEventListener('click', (e) => {
    const btn = e.currentTarget;
    const collapsed = !shell.classList.contains('is-collapsed');
    shell.classList.toggle('is-collapsed', collapsed);
    btn.setAttribute('aria-pressed', String(collapsed));
    btn.querySelector('use')?.setAttribute('href', '/static/icons.svg?v=3.0.0#' + (collapsed ? 'panel-left-open' : 'panel-left-close'));
    fetch('/ui/sidebar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ collapsed, csrf: csrf() }) }).catch(() => {});
  });

  // ---- account menu
  const menu = $('[data-menu]');
  document.addEventListener('click', (e) => { if (menu?.open && !menu.contains(e.target)) menu.open = false; });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (menu?.open) { menu.open = false; menu.querySelector('summary')?.focus(); }
      if (shell?.classList.contains('nav-open')) { setNav(false); toggle?.focus(); }
    }
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) {
      const search = $('[data-hotkey="/"]');
      if (search && search.offsetParent !== null) { e.preventDefault(); search.focus(); }
    }
  });

  // ---- copy to clipboard
  async function copy(value) {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      try { await navigator.clipboard.writeText(value); return true; } catch { /* fall back */ }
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
    toast(ok ? 'Link copied' : 'Copy failed. Select the link and copy it manually.', !ok);
  });

  $$('[data-autodismiss]').forEach((el) => setTimeout(() => { el.hidden = true; }, 8000));

  // ---- confirm dialog for destructive forms
  const dialog = $('#confirm-dialog');
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement) || !form.dataset.confirm || form.dataset.confirmed) return;
    e.preventDefault();
    if (!dialog?.showModal) { if (window.confirm(form.dataset.confirm)) { form.dataset.confirmed = '1'; form.submit(); } return; }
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
  }, true);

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

  // ---- loading state on submit
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (e.defaultPrevented || !(form instanceof HTMLFormElement) || !form.matches('[data-busy]')) return;
    const btn = e.submitter || form.querySelector('button[type=submit]');
    if (btn) setTimeout(() => btn.setAttribute('aria-busy', 'true'), 0);
  });

  $$('form[data-autosubmit] select').forEach((s) => s.addEventListener('change', () => s.form.submit()));

  // ---- unsaved-changes guard
  $$('form[data-dirty-guard]').forEach((form) => {
    const note = $('[data-dirty-note]', form);
    const snapshot = () => new URLSearchParams(new FormData(form)).toString();
    let initial = snapshot();
    let submitting = false;
    const check = () => { const dirty = snapshot() !== initial; if (note) note.hidden = !dirty; return dirty; };
    form.addEventListener('input', check);
    form.addEventListener('change', check);
    form.addEventListener('rs:changed', check);
    form.addEventListener('submit', () => { submitting = true; });
    window.addEventListener('beforeunload', (e) => { if (!submitting && check()) { e.preventDefault(); e.returnValue = ''; } });
    if ($('.alert-error')) { initial = ''; check(); }
  });

  // ---- business form: slug, brand colour, logo, live preview
  const nameInput = $('#name');
  const slugInput = $('[data-slug-input]');
  const slugStatus = $('#slug-status');
  if (slugInput && slugStatus) {
    let touched = slugInput.value.length > 0;
    let timer;
    const slugify = (v) => v.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 80).replace(/-+$/, '');
    const status = (cls, html) => { slugStatus.className = 'slug-status ' + cls; slugStatus.textContent = html; };
    const check = async (slug) => {
      if (!slug) { status('', ''); return; }
      try {
        const r = await fetch('/admin/api/slug?slug=' + encodeURIComponent(slug), { headers: { Accept: 'application/json' } });
        const d = await r.json();
        if (slugInput.value !== slug) return;
        if (!d.valid) status('bad', 'Use lowercase letters, numbers and single hyphens (not a reserved word).');
        else if (d.available) status('ok', '✓ Available: /r/' + slug);
        else status('bad', 'Already taken. Try “' + d.suggestion + '”.');
      } catch { status('', ''); }
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => check(slugInput.value), 250); };
    nameInput?.addEventListener('input', () => { if (!touched) { slugInput.value = slugify(nameInput.value); schedule(); } });
    slugInput.addEventListener('input', () => {
      touched = slugInput.value.length > 0;
      const cleaned = slugInput.value.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-{2,}/g, '-');
      if (cleaned !== slugInput.value) slugInput.value = cleaned;
      schedule();
    });
    if (slugInput.value) schedule();
  }

  const preview = $('#preview');
  const industry = $('#industry');
  const businessTypeField = $('#business-type-field');
  const businessType = $('#business_type');
  if (industry && businessTypeField && businessType) {
    const syncBusinessType = () => {
      const healthcare = industry.value === 'healthcare';
      businessTypeField.hidden = !healthcare;
      businessType.disabled = !healthcare;
      businessType.required = healthcare;
    };
    industry.addEventListener('change', syncBusinessType);
    syncBusinessType();
  }
  if (preview) {
    const accent = $('#accent');
    const picker = $('#accent-picker');
    const mono = $('#preview-mono');
    const logo = $('#logo_url');
    const logoErr = $('#logo-load-error');
    const valid = (v) => /^#[0-9a-fA-F]{6}$/.test(v);
    const lum = (hex) => {
      const c = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const apply = (v) => {
      if (!valid(v)) return;
      const L = lum(v);
      preview.style.setProperty('--brand', v);
      preview.style.setProperty('--on-brand', 1.05 / (L + 0.05) >= (L + 0.05) / 0.05 ? '#FFFFFF' : '#17152D');
    };
    const changed = () => accent.form.dispatchEvent(new Event('rs:changed'));
    picker?.addEventListener('input', () => { accent.value = picker.value.toUpperCase(); apply(picker.value); changed(); });
    accent?.addEventListener('input', () => { if (valid(accent.value)) { picker.value = accent.value; apply(accent.value); } });
    $$('[data-swatch]').forEach((b) => b.addEventListener('click', () => { accent.value = b.dataset.swatch; picker.value = b.dataset.swatch; apply(b.dataset.swatch); changed(); }));
    apply(accent?.value || '');
    const text = (sel, v, fb) => { const el = $(sel); if (el) el.textContent = v || fb; };
    const letter = () => (($('#name')?.value || 'B').trim()[0] || 'B').toUpperCase();
    $('#name')?.addEventListener('input', (e) => { text('#preview-name', e.target.value, 'Business name'); if (!logo.value) mono.textContent = letter(); });
    $('#location')?.addEventListener('input', (e) => text('#preview-location', e.target.value, ''));
    $('#welcome_message')?.addEventListener('input', (e) => text('#preview-welcome', e.target.value, 'How was your experience?'));
    let lt;
    const showLogo = () => {
      const url = logo.value.trim();
      logoErr.hidden = true;
      if (!/^https:\/\/\S+\.\S+/.test(url)) { mono.textContent = letter(); return; }
      const img = new Image();
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => mono.replaceChildren(img);
      img.onerror = () => { logoErr.hidden = false; mono.textContent = letter(); };
      img.src = url;
    };
    logo?.addEventListener('input', () => { clearTimeout(lt); lt = setTimeout(showLogo, 400); });
    if (logo?.value) showLogo();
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
      if (counter) counter.textContent = items.length + ' of 30';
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
        if ($$('[data-sugg]', list).length <= 1) { toast('Keep at least one suggestion.', true); return; }
        const next = item.nextElementSibling || item.previousElementSibling;
        item.remove();
        renumber();
        $('input', next)?.focus();
        return;
      }
      const move = e.target.closest('[data-move]');
      if (move) {
        const dir = Number(move.dataset.move);
        const sib = dir < 0 ? item.previousElementSibling : item.nextElementSibling;
        if (!sib) return;
        if (dir < 0) sib.before(item); else sib.after(item);
        renumber();
        move.focus();
      }
    });
    renumber();
  }

  // ---- broken logo fallback
  for (const img of $$('img[data-fallback]')) {
    const fb = () => { img.parentElement.textContent = img.dataset.fallback; };
    if (img.complete && img.naturalWidth === 0) fb();
    else img.addEventListener('error', fb, { once: true });
  }
})();
