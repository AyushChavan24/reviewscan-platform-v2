"""Real-browser tests (Chromium via Playwright) against the Worker in the local Cloudflare runtime.

Uses the demo-seeded server. Screenshots are written to docs/screenshots/after/.
"""
import json
from pathlib import Path

import pytest

from conftest import ADMIN_EMAIL, PASSWORD, form_token

SHOTS = Path(__file__).resolve().parents[2] / "docs" / "screenshots" / "after"
AXE = Path(__file__).resolve().parents[2] / "tests" / "e2e" / "vendor" / "axe.min.js"
WIDTHS = [320, 360, 390, 430, 768, 1024, 1440]
OWNER = ("owner@makeit.example.com", "Saffron-Lantern-2026")


@pytest.fixture(scope="module")
def site(demo_server, browser):
    """Demo server plus an owner account for MakeIt Digital Media (business 101)."""
    import httpx
    from conftest import csrf_from, login
    c = httpx.Client(base_url=demo_server.base, timeout=30)
    login(c, ADMIN_EMAIL)
    token = csrf_from(c.get("/admin/businesses/101").text)
    r = c.post("/admin/businesses/101/owners", data={"csrf_token": token, "email": OWNER[0], "name": "Meera Joshi", "password": OWNER[1]})
    assert r.status_code == 303, r.text[:400]
    return demo_server


def make_page(browser, site, width=390, height=844, who=None, bypass_csp=False):
    mobile = width < 700
    ctx = browser.new_context(viewport={"width": width, "height": height}, base_url=site.base, device_scale_factor=2 if mobile else 1,
                              is_mobile=mobile, has_touch=mobile, bypass_csp=bypass_csp)
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=site.base)
    for pattern in ("https://g.page/**", "https://*.google.com/**", "https://maps.app.goo.gl/**"):
        ctx.route(pattern, lambda route: route.fulfill(status=200, content_type="text/html", body="<title>Google (stub)</title><h1>Google review stub</h1>"))
    page = ctx.new_page()
    page.set_default_timeout(10000)
    if who:
        page.goto("/login")
        page.fill("#email", who[0])
        page.fill("#password", who[1])
        page.click("button[type=submit]")
        page.wait_for_url("**/admin" if who[0] == ADMIN_EMAIL else "**/app")
    return page


def overflow(page) -> int:
    return page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")


def shot(page, name: str, full=True):
    SHOTS.mkdir(parents=True, exist_ok=True)
    page.wait_for_timeout(250)
    page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=full)


ADMIN_PAGES = [
    ("admin-dashboard", "/admin"), ("business-list", "/admin/businesses"), ("add-business", "/admin/businesses/new"),
    ("business-detail", "/admin/businesses/101"), ("edit-business", "/admin/businesses/102/edit"),
    ("suggestions", "/admin/businesses/101/suggestions"), ("feedback-all", "/admin/feedback"),
    ("qr-index", "/admin/qr"), ("qr-management", "/app/businesses/101/qr"), ("activity-log", "/admin/audit"),
    ("account", "/account"), ("feedback-detail-admin", "/app/feedback/2"),
]
OWNER_PAGES = [("owner-overview", "/app"), ("owner-inbox", "/app/businesses/101/feedback"), ("owner-feedback-detail", "/app/feedback/1"), ("owner-qr", "/app/businesses/101/qr")]


@pytest.mark.parametrize("width", WIDTHS)
def test_admin_screens(browser, site, width):
    page = make_page(browser, site, width, 900, who=(ADMIN_EMAIL, PASSWORD))
    for name, path in ADMIN_PAGES:
        page.goto(path)
        assert overflow(page) <= 0, f"{path} overflows by {overflow(page)}px at {width}"
        if width in (390, 1440) or (width == 768 and name in ("admin-dashboard", "business-list")):
            shot(page, f"{name}-{width}")
    page.context.close()


@pytest.mark.parametrize("width", WIDTHS)
def test_owner_screens(browser, site, width):
    page = make_page(browser, site, width, 900, who=OWNER)
    for name, path in OWNER_PAGES:
        page.goto(path)
        assert overflow(page) <= 0, f"{path} overflows at {width}"
        if width in (390, 1440):
            shot(page, f"{name}-{width}")
    page.context.close()


@pytest.mark.parametrize("width", WIDTHS)
def test_customer_screens(browser, site, width):
    page = make_page(browser, site, width, 844 if width < 700 else 900)
    page.goto("/r/bloom-beauty-studio")
    assert overflow(page) <= 0
    shot(page, f"customer-rate-{width}", full=False)
    page.click('[data-rating="5"]')
    page.wait_for_selector('[data-step="review"]:not([hidden])')
    page.click(".rv-card >> nth=0")
    assert overflow(page) <= 0
    if width in (320, 390, 1440):
        shot(page, f"customer-review-{width}")
    page.click('[data-step="review"] .rv-back')
    page.click('[data-rating="2"]')
    page.wait_for_selector('[data-step="feedback"]:not([hidden])')
    page.check('input[value="wait"]', force=True)
    assert overflow(page) <= 0
    if width in (320, 390, 1440):
        shot(page, f"customer-feedback-{width}")
    page.context.close()


def test_public_and_error_screens(browser, site):
    page = make_page(browser, site, 390, 844)
    for name, path in [("login", "/login"), ("owner-login", "/owner/login"), ("customer-paused", "/r/northwind-repairs"), ("privacy", "/privacy"), ("error-404", "/nope")]:
        page.goto(path)
        assert overflow(page) <= 0
        shot(page, f"{name}-390")
    desk = make_page(browser, site, 1440, 900)
    desk.goto("/login")
    shot(desk, "login-1440", full=False)


# ---------------------------------------------------------------- customer flows

@pytest.mark.parametrize("rating", [4, 5])
def test_positive_ratings_copy_and_open_google(browser, site, rating):
    page = make_page(browser, site)
    page.goto("/r/makeit-digital-media")
    page.click(f'[data-rating="{rating}"]')
    page.wait_for_selector('[data-step="review"]:not([hidden])')
    assert page.get_attribute('[data-step="review"] [data-picked]', "aria-label") == f"{rating} / 5"
    texts = page.locator(".rv-card .txt").all_inner_texts()
    assert texts and all("[" not in t and "{" not in t for t in texts) and any("MakeIt" in t for t in texts)
    page.click(".rv-card >> nth=1")
    assert page.get_attribute(".rv-card >> nth=1", "aria-checked") == "true"
    assert page.input_value("#rv-text") == texts[1]
    edited = texts[1] + " Thank you!"
    page.fill("#rv-text", edited)
    page.click("#rv-copy")
    assert "Tick the box" in page.inner_text("[data-review-error]")
    page.check("#rv-confirm")
    with page.context.expect_page() as popup_info:
        page.click("#rv-copy")
    popup = popup_info.value
    popup.wait_for_load_state()
    assert popup.url.startswith("https://g.page/r/DEMO-makeit/review") and "Google review stub" in popup.content()
    assert page.evaluate("navigator.clipboard.readText()") == edited
    page.wait_for_selector('[data-step="copied"]:not([hidden])')
    assert page.input_value("#rv-copied") == edited
    if rating == 5:
        shot(page, "customer-copied-390")
    page.context.close()


def test_review_validation_and_categories(browser, site):
    page = make_page(browser, site)
    page.goto("/r/makeit-digital-media")
    page.click('[data-rating="5"]')
    page.check("#rv-confirm")
    page.fill("#rv-text", "Great")
    page.click("#rv-copy")
    assert "15 characters" in page.inner_text("[data-review-error]")
    page.fill("#rv-text", "The [service] was really very good.")
    page.click("#rv-copy")
    assert "placeholder" in page.inner_text("[data-review-error]")
    page.click('.rv-chip:has-text("SEO")')
    assert all(c == "SEO" for c in page.locator(".rv-card .cat").all_inner_texts())
    page.context.close()


@pytest.mark.parametrize("rating", [1, 2, 3])
def test_low_ratings_private_feedback_saved(browser, site, rating):
    page = make_page(browser, site)
    page.goto("/r/bloom-beauty-studio")
    page.click(f'[data-rating="{rating}"]')
    step = page.locator('[data-step="feedback"]')
    step.wait_for(state="visible")
    google = step.locator('a:has-text("Write a Google review")')
    assert google.is_visible() and google.get_attribute("href") == "https://g.page/r/DEMO-bloom/review"  # no review gating
    page.click("#fb-submit")
    assert "at least 10 characters" in page.inner_text("#fb-message-error")
    assert page.get_attribute("#fb-message", "aria-invalid") == "true"
    message = f"Browser test rating {rating}: my appointment started late."
    page.fill("#fb-message", message)
    page.fill("#fb-email", "bad@")
    page.click("#fb-submit")
    assert "valid email" in page.inner_text("#fb-email-error")
    page.fill("#fb-email", "customer@example.com")
    page.fill("#fb-name", "Browser Customer")
    page.fill("#fb-phone", "+91 90000 11111")
    page.check('input[value="wait"]', force=True)
    page.click("#fb-submit")
    page.wait_for_selector('[data-step="thanks"]:not([hidden])')
    assert page.is_visible("[data-reply-note]")
    if rating == 2:
        shot(page, "customer-thanks-390")
    rows = site.wait_for("SELECT rating, name, email, phone, topics FROM feedback WHERE message = ?", message)
    assert rows == [{"rating": rating, "name": "Browser Customer", "email": "customer@example.com", "phone": "+91 90000 11111", "topics": "wait"}]
    page.context.close()


def test_server_and_network_errors_keep_message(browser, site):
    page = make_page(browser, site)
    page.route("**/api/r/*/feedback", lambda r: r.fulfill(status=429, content_type="application/json", body=json.dumps({"error": "Too many messages right now."})))
    page.goto("/r/bloom-beauty-studio")
    page.click('[data-rating="1"]')
    page.fill("#fb-message", "This should show the server error message.")
    page.click("#fb-submit")
    page.locator("[data-feedback-error]").wait_for(state="visible")
    assert "Too many messages" in page.inner_text("[data-feedback-error]")
    page.unroute("**/api/r/*/feedback")
    page.route("**/api/r/*/feedback", lambda r: r.abort())
    page.click("#fb-submit")
    for _ in range(50):
        if "connection" in page.inner_text("[data-feedback-error]"):
            break
        page.wait_for_timeout(100)
    assert "connection" in page.inner_text("[data-feedback-error]")
    assert page.input_value("#fb-message").startswith("This should")
    page.context.close()


def test_language_switch_updates_page_and_persists(browser, site):
    page = make_page(browser, site)
    page.goto("/r/bloom-beauty-studio")
    page.select_option("#rv-lang", "hi")
    assert page.inner_text("#rv-word") == "" and "स्टार" in page.inner_text(".rv-lede")
    page.click('[data-rating="2"]')
    page.wait_for_selector('[data-step="feedback"]:not([hidden])')
    assert page.inner_text("#feedback-title") == "हमें बताइए क्या हुआ"
    shot(page, "customer-feedback-hindi-390")
    page.goto("/r/makeit-digital-media")
    assert page.inner_text("#rate-title") == "आपका अनुभव कैसा रहा?"  # cookie remembered
    page.select_option("#rv-lang", "mr")
    assert page.inner_text("#rate-title") == "तुमचा अनुभव कसा होता?"
    page.context.close()


def test_back_button_and_keyboard_only(browser, site):
    page = make_page(browser, site, 1280, 900)
    page.goto("/r/makeit-digital-media")
    page.focus('[data-rating="1"]')
    for _ in range(4):
        page.keyboard.press("ArrowRight")
    assert page.evaluate("document.activeElement.dataset.rating") == "5"
    assert page.evaluate("getComputedStyle(document.activeElement).outlineStyle") != "none"
    page.keyboard.press("Enter")
    page.wait_for_selector('[data-step="review"]:not([hidden])')
    page.focus(".rv-card >> nth=0")
    page.keyboard.press("ArrowDown")
    assert page.get_attribute(".rv-card >> nth=1", "aria-checked") == "true"
    page.go_back()
    page.wait_for_selector('[data-step="rate"]:not([hidden])')
    page.context.close()


@pytest.mark.parametrize("width", [320, 390])
def test_touch_targets(browser, site, width):
    page = make_page(browser, site, width, 760)
    page.goto("/r/makeit-digital-media")
    small = page.evaluate("""() => [...document.querySelectorAll('.rv-step:not([hidden]) button, .rv-step:not([hidden]) a, #rv-lang')]
      .map(e => [e.textContent.trim().slice(0, 24) || e.getAttribute('aria-label'), e.getBoundingClientRect()])
      .filter(([, r]) => r.width && (r.height < 34 || (r.width < 44 && r.height < 44))).map(([t, r]) => `${t} ${r.width}x${r.height}`)""")
    assert small == []
    page.click('[data-rating="5"]')
    page.wait_for_selector('[data-step="review"]:not([hidden])')
    small = page.evaluate("""() => [...document.querySelectorAll('.rv-step:not([hidden]) button:not(.rv-chip), .rv-step:not([hidden]) a, .rv-step:not([hidden]) textarea')]
      .map(e => [e.textContent.trim().slice(0, 24), e.getBoundingClientRect()]).filter(([, r]) => r.width && r.height < 44).map(([t, r]) => `${t} ${r.height}`)""")
    assert small == []
    page.context.close()


def test_customer_page_weight(browser, site):
    page = make_page(browser, site)
    page.goto("/r/makeit-digital-media", wait_until="load")
    stats = page.evaluate("""() => { const n = performance.getEntriesByType('navigation')[0]; const r = performance.getEntriesByType('resource');
      return { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), html: n.encodedBodySize,
               bytes: r.reduce((s, x) => s + (x.encodedBodySize || 0), n.encodedBodySize || 0), requests: r.length + 1 }; }""")
    cls = page.evaluate("""() => new Promise(res => { let v = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) v += e.value; })
      .observe({ type: 'layout-shift', buffered: true }); setTimeout(() => res(v), 600); })""")
    print(f"\ncustomer page (390px, local): {stats}, CLS={cls:.4f}")
    (SHOTS.parent / "after" / "perf.json").write_text(json.dumps({**stats, "cls": round(cls, 4)}, indent=2))
    assert stats["bytes"] < 200_000 and stats["requests"] <= 12 and cls < 0.1
    page.context.close()


# ---------------------------------------------------------------- accessibility

AXE_VIEWS = [
    ("/r/makeit-digital-media", None, None), ("/r/makeit-digital-media", None, '[data-rating="5"]'), ("/r/bloom-beauty-studio", None, '[data-rating="2"]'),
    ("/login", None, None), ("/privacy", None, None), ("/admin", "admin", None), ("/admin/businesses", "admin", None),
    ("/admin/businesses/new", "admin", None), ("/admin/businesses/101", "admin", None), ("/admin/businesses/101/suggestions", "admin", None),
    ("/admin/feedback", "admin", None), ("/admin/qr", "admin", None), ("/app/businesses/101/qr", "admin", None), ("/admin/audit", "admin", None),
    ("/app", "owner", None), ("/app/businesses/101/feedback", "owner", None), ("/app/feedback/1", "owner", None), ("/account", "owner", None),
]


@pytest.mark.parametrize("path,who,click", AXE_VIEWS)
def test_axe_no_serious_violations(browser, site, path, who, click):
    creds = {"admin": (ADMIN_EMAIL, PASSWORD), "owner": OWNER}.get(who or "")
    page = make_page(browser, site, 1280, 900, who=creds, bypass_csp=True)  # bypass only so axe can be injected
    page.goto(path)
    if click:
        page.click(click)
    page.wait_for_timeout(700)
    page.add_script_tag(content=AXE.read_text(encoding="utf-8"))
    violations = page.evaluate("""async () => (await axe.run(document, { resultTypes: ['violations'] })).violations
      .filter(v => ['serious', 'critical'].includes(v.impact)).map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(' | ')}`)""")
    assert violations == [], "\n".join(violations)
    page.context.close()


# ---------------------------------------------------------------- admin & owner flows

def test_admin_creates_business_with_live_preview(browser, site):
    page = make_page(browser, site, 1440, 900, who=(ADMIN_EMAIL, PASSWORD))
    page.goto("/admin/businesses/new")
    page.fill("#name", "Sunrise Yoga Loft")
    assert page.input_value("#slug") == "sunrise-yoga-loft"
    page.wait_for_selector(".slug-status.ok")
    assert page.is_visible("[data-dirty-note]")
    page.fill("#google_review_url", "https://g.page/r/DEMO-yoga/review")
    page.fill("#owner_email", "studio@yoga.example.com")
    page.click('[data-swatch="#0F766E"]')
    assert page.evaluate("getComputedStyle(document.getElementById('preview')).getPropertyValue('--brand').trim()") == "#0F766E"
    assert page.inner_text("#preview-name") == "Sunrise Yoga Loft"
    shot(page, "add-business-filled-1440", full=False)
    page.click("button:has-text('Create business')")
    page.wait_for_url("**/admin/businesses/*?notice=created")
    assert "Business created" in page.inner_text(".alert-success")
    page.click(".urlbox button")
    assert page.evaluate("navigator.clipboard.readText()").endswith("/r/sunrise-yoga-loft")
    assert site.query("SELECT accent, owner_email FROM businesses WHERE slug = 'sunrise-yoga-loft'") == [{"accent": "#0F766E", "owner_email": "studio@yoga.example.com"}]
    page.context.close()


def test_sidebar_collapse_persists_after_reload(browser, site):
    page = make_page(browser, site, 1440, 900, who=(ADMIN_EMAIL, PASSWORD))
    page.click("[data-collapse]")
    page.wait_for_timeout(400)
    page.reload()
    assert "is-collapsed" in page.get_attribute("#shell", "class")
    shot(page, "admin-dashboard-collapsed-1440", full=False)
    page.click("[data-collapse]")
    page.wait_for_timeout(400)
    page.reload()
    assert "is-collapsed" not in page.get_attribute("#shell", "class")
    page.context.close()


def test_account_menu_and_mobile_drawer(browser, site):
    page = make_page(browser, site, 390, 844, who=(ADMIN_EMAIL, PASSWORD))
    page.click("[data-nav-toggle]")
    page.wait_for_timeout(350)
    assert page.get_attribute("[data-nav-toggle]", "aria-expanded") == "true"
    assert page.evaluate("document.getElementById('sidebar').getBoundingClientRect().left") >= 0
    shot(page, "mobile-nav-open-390", full=False)
    page.keyboard.press("Escape")
    assert page.get_attribute("[data-nav-toggle]", "aria-expanded") == "false"
    page.click(".account > summary")
    assert page.is_visible(".account .menu")
    page.keyboard.press("Escape")
    assert not page.is_visible(".account .menu")
    page.context.close()


def test_confirm_dialog_and_suggestion_editor(browser, site):
    page = make_page(browser, site, 1280, 900, who=(ADMIN_EMAIL, PASSWORD))
    page.goto("/admin/businesses?q=chai")
    page.click("button[title='Deactivate']")
    page.locator("#confirm-dialog").wait_for(state="visible")
    shot(page, "confirm-dialog-1280", full=False)
    page.click("#confirm-dialog button[value='cancel']")
    assert site.query("SELECT active FROM businesses WHERE id = 103")[0]["active"] == 1
    page.goto("/admin/businesses/102/suggestions")
    before = page.locator("[data-sugg]").count()
    page.click("[data-add-sugg]")
    new = page.locator("[data-sugg]").last
    new.locator("input[name=title]").fill("Gentle hands")
    new.locator("textarea[name=text]").fill("The therapist was gentle and checked in on me often.")
    new.locator("[data-move='-1']").click()
    page.locator("[data-sugg]").first.locator("[data-remove]").click()
    page.click("button:has-text('Save suggestions')")
    page.wait_for_url("**notice=suggestions")
    assert page.locator("[data-sugg]").count() == before
    page.goto("/r/bloom-beauty-studio")
    page.click('[data-rating="5"]')
    if page.locator(".rv-more").count():
        page.click(".rv-more")
    assert "Gentle hands" in page.inner_text("[data-cards]")
    page.context.close()


def test_owner_isolation_in_browser(browser, site):
    page = make_page(browser, site, 1280, 900, who=OWNER)
    assert "Bloom" not in page.inner_text("body")
    assert page.goto("/app/businesses/102/feedback").status == 404
    assert page.goto("/admin").status == 403
    page.goto("/app/feedback/2")
    assert "Retry email now" in page.inner_text("body")
    page.click("button:has-text('Mark as unread')") if page.locator("button:has-text('Mark as unread')").count() else None
    page.context.close()


def test_printed_card_render(browser, site):
    """Rasterise the real card PDF so the print design can be reviewed in docs/screenshots."""
    pymupdf = pytest.importorskip("pymupdf")
    page = make_page(browser, site, 1280, 900, who=(ADMIN_EMAIL, PASSWORD))
    resp = page.request.get("/app/businesses/101/card.pdf")
    doc = pymupdf.open(stream=resp.body(), filetype="pdf")
    SHOTS.mkdir(parents=True, exist_ok=True)
    doc[0].get_pixmap(dpi=300).save(str(SHOTS / "qr-card-print-300dpi.png"))
    sheet = pymupdf.open(stream=page.request.get("/app/businesses/102/sheet.pdf").body(), filetype="pdf")
    sheet[0].get_pixmap(dpi=90).save(str(SHOTS / "qr-a4-sheet.png"))
    page.context.close()


def test_form_token_helper_matches_worker(site):
    """Guard: tests sign tokens like the Worker, so a backdated token must be accepted."""
    import httpx
    r = httpx.post(f"{site.base}/api/r/chai-point-cafe/feedback", headers={"CF-Connecting-IP": "192.0.2.200"},
                   json={"rating": 2, "message": "Token helper check message.", "token": form_token("chai-point-cafe")})
    assert r.status_code == 200
