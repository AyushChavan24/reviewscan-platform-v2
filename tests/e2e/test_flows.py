"""End-to-end customer, owner and admin flows in a real browser (Chromium via Playwright)."""
import json
import sqlite3
from pathlib import Path

import pytest

ADMIN = ("admin@reviewscan.test", "Admin-Password-2026")
OWNER = ("owner@makeit.test", "Owner-Password-2026")
AXE = (Path(__file__).parent / "vendor" / "axe.min.js").read_text(encoding="utf-8")


def rows(server, sql, *args):
    with sqlite3.connect(server["db"]) as con:
        return con.execute(sql, args).fetchall()


# ---------------------------------------------------------------- customer

@pytest.mark.parametrize("rating", [4, 5])
def test_positive_rating_copy_and_post(make_page, rating):
    page = make_page(390, 844)
    page.goto("/r/makeit-digital-media")
    page.click(f'[data-rating="{rating}"]')
    page.wait_for_selector('[data-step="review"]:not([hidden])')
    assert page.get_attribute('[data-step="review"] [data-picked]', "aria-label") == f"You rated {rating} out of 5"

    # Suggestions are business-specific and contain no placeholders.
    texts = page.locator(".rv-option .text").all_inner_texts()
    assert texts and all("[" not in t and "{" not in t for t in texts)
    assert any("MakeIt Digital Media" in t for t in texts)

    page.click(".rv-option >> nth=1")
    assert page.get_attribute(".rv-option >> nth=1", "aria-checked") == "true"
    chosen = page.input_value("#review-text")
    assert chosen == texts[1]

    # Edit the suggestion.
    page.fill("#review-text", chosen + " Thank you!")

    # Must confirm it reflects their own experience.
    page.click("#copy-post")
    assert "Tick the box" in page.inner_text("[data-review-error]")
    page.check("#confirm-true")

    with page.context.expect_page() as popup_info:
        page.click("#copy-post")
    popup = popup_info.value
    popup.wait_for_load_state()
    assert popup.url.startswith("https://g.page/r/TESTONLY-makeit/review")
    assert "Google stub" in popup.content()
    assert page.evaluate("navigator.clipboard.readText()") == chosen + " Thank you!"
    page.wait_for_selector('[data-step="copied"]:not([hidden])')
    assert "Paste" in page.inner_text('[data-step="copied"]')
    assert page.text_content("[data-copied-text]") == chosen + " Thank you!"


def test_review_validation_rejects_placeholders_and_short_text(make_page):
    page = make_page(390, 844)
    page.goto("/r/makeit-digital-media")
    page.click('[data-rating="5"]')
    page.check("#confirm-true")
    page.fill("#review-text", "Great")
    page.click("#copy-post")
    assert "15 characters" in page.inner_text("[data-review-error]")
    page.fill("#review-text", "The [service] was really very good.")
    page.click("#copy-post")
    assert "placeholder" in page.inner_text("[data-review-error]")


def test_category_chips_filter_suggestions(make_page):
    page = make_page(390, 844)
    page.goto("/r/makeit-digital-media")
    page.click('[data-rating="5"]')
    page.click('.rv-chip:has-text("SEO")')
    titles = page.locator(".rv-option strong").all_inner_texts()
    assert titles and all("SEO" in t for t in titles)


@pytest.mark.parametrize("rating", [1, 2, 3])
def test_low_rating_private_feedback(make_page, server, rating):
    page = make_page(390, 844)
    page.goto("/r/bloom-beauty-studio")
    page.click(f'[data-rating="{rating}"]')
    step = page.locator('[data-step="feedback"]')
    step.wait_for(state="visible")
    # No review gating: Google is still offered.
    google = step.locator('a:has-text("Write a Google review")')
    assert google.is_visible() and google.get_attribute("href") == "https://g.page/r/TESTONLY-bloom/review"

    page.click("#fb-submit")
    assert "at least 10 characters" in page.inner_text("#fb-message-error")
    assert page.get_attribute("#fb-message", "aria-invalid") == "true"
    message = f"E2E rating {rating}: the appointment started late."
    page.fill("#fb-message", message)
    page.fill("#fb-email", "not-an-email")
    page.click("#fb-submit")
    assert "valid email" in page.inner_text("#fb-email-error")
    page.fill("#fb-email", "customer@example.com")
    page.fill("#fb-name", "E2E Customer")
    page.click("#fb-submit")
    page.wait_for_selector('[data-step="thanks"]:not([hidden])')
    assert "sent" in page.inner_text("#thanks-title")
    for _ in range(50):  # the email step runs in the background after the response
        saved = rows(server, "SELECT rating, name, email, email_status FROM feedback WHERE message = ?", message)
        if saved and saved[0][3] != "sending":
            break
        page.wait_for_timeout(100)
    assert saved == [(rating, "E2E Customer", "customer@example.com", "pending")]


def test_server_error_message_is_shown(make_page):
    page = make_page(390, 844)
    page.route("**/api/r/*/feedback", lambda r: r.fulfill(status=429, content_type="application/json",
                                                            body=json.dumps({"error": "Too many messages right now."})))
    page.goto("/r/bloom-beauty-studio")
    page.click('[data-rating="1"]')
    page.fill("#fb-message", "This should show the server error message.")
    page.click("#fb-submit")
    banner = page.locator("[data-feedback-error]")
    banner.wait_for(state="visible")
    assert "Too many messages" in banner.inner_text()
    assert page.input_value("#fb-message").startswith("This should")  # text kept


def test_network_failure_keeps_message(make_page):
    page = make_page(390, 844)
    page.route("**/api/r/*/feedback", lambda r: r.abort())
    page.goto("/r/bloom-beauty-studio")
    page.click('[data-rating="2"]')
    page.fill("#fb-message", "Network failure while sending this one.")
    page.click("#fb-submit")
    page.locator("[data-feedback-error]").wait_for(state="visible")
    assert "connection" in page.inner_text("[data-feedback-error]")


def test_back_button_returns_to_rating(make_page):
    page = make_page(390, 844)
    page.goto("/r/makeit-digital-media")
    page.click('[data-rating="4"]')
    page.wait_for_selector('[data-step="review"]:not([hidden])')
    page.go_back()
    page.wait_for_selector('[data-step="rate"]:not([hidden])')


def test_keyboard_only_customer_flow(make_page):
    page = make_page(1280, 900)
    page.goto("/r/makeit-digital-media")
    page.focus('[data-rating="1"]')
    for _ in range(4):
        page.keyboard.press("ArrowRight")
    assert page.evaluate("document.activeElement.dataset.rating") == "5"
    outline = page.evaluate("getComputedStyle(document.activeElement).outlineStyle")
    assert outline != "none"
    page.keyboard.press("Enter")
    page.wait_for_selector('[data-step="review"]:not([hidden])')
    page.focus(".rv-option >> nth=0")
    page.keyboard.press("ArrowDown")
    assert page.get_attribute(".rv-option >> nth=1", "aria-checked") == "true"


def test_inactive_and_missing_pages(make_page):
    page = make_page(390, 844)
    r = page.goto("/r/northwind-repairs")
    assert r.status == 404 and "paused" in page.inner_text("h1")
    assert page.goto("/r/nope").status == 404


def test_touch_targets_are_large_enough(make_page):
    page = make_page(360, 760)
    page.goto("/r/makeit-digital-media")
    small = page.evaluate("""() => [...document.querySelectorAll('.rv-step:not([hidden]) button, .rv-step:not([hidden]) a')]
        .map(e => [e.textContent.trim() || e.getAttribute('aria-label'), e.getBoundingClientRect()])
        .filter(([, r]) => r.width && (r.height < 44 || r.width < 44)).map(([t, r]) => `${t} ${r.width}x${r.height}`)""")
    assert small == []
    page.click('[data-rating="5"]')
    small = page.evaluate("""() => [...document.querySelectorAll('.rv-step:not([hidden]) button:not(.rv-chip), .rv-step:not([hidden]) a, .rv-step:not([hidden]) textarea')]
        .map(e => [e.textContent.trim().slice(0, 30), e.getBoundingClientRect()])
        .filter(([, r]) => r.width && r.height < 44).map(([t, r]) => `${t} ${r.height}`)""")
    assert small == []


def test_customer_page_weight_and_timing(make_page):
    page = make_page(390, 844)
    page.goto("/r/makeit-digital-media", wait_until="load")
    stats = page.evaluate("""() => {
        const nav = performance.getEntriesByType('navigation')[0];
        const res = performance.getEntriesByType('resource');
        return { dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd,
                 bytes: res.reduce((s, r) => s + (r.encodedBodySize || 0), nav.encodedBodySize || 0), requests: res.length + 1 };
    }""")
    print(f"\ncustomer page: {stats}")
    assert stats["bytes"] < 250_000 and stats["requests"] <= 12


# ---------------------------------------------------------------- accessibility

@pytest.mark.parametrize("path,who,setup", [
    ("/r/makeit-digital-media", None, None),
    ("/r/makeit-digital-media", None, '[data-rating="5"]'),
    ("/r/bloom-beauty-studio", None, '[data-rating="2"]'),
    ("/login", None, None),
    ("/admin", ADMIN, None),
    ("/admin/businesses", ADMIN, None),
    ("/admin/businesses/new", ADMIN, None),
    ("/admin/businesses/1", ADMIN, None),
    ("/admin/businesses/1/suggestions", ADMIN, None),
    ("/app/businesses/1/qr", ADMIN, None),
    ("/admin/feedback", ADMIN, None),
    ("/app", OWNER, None),
    ("/app/feedback/1", OWNER, None),
])
def test_axe_has_no_serious_violations(make_page, path, who, setup):
    page = make_page(1280, 900, login=who, bypass_csp=True)  # test-only, so axe can be injected
    page.goto(path)
    if setup:
        page.click(setup)
    page.wait_for_timeout(600)  # let entrance animations finish before measuring contrast
    page.add_script_tag(content=AXE)
    result = page.evaluate("""async () => {
        const r = await axe.run(document, { resultTypes: ['violations'] });
        return r.violations.filter(v => ['serious', 'critical'].includes(v.impact))
            .map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(' | ')}`);
    }""")
    assert result == [], "\n".join(result)


# ---------------------------------------------------------------- admin & owner

def test_admin_creates_business_through_ui(make_page, server):
    page = make_page(1440, 900, login=ADMIN)
    page.goto("/admin/businesses/new")
    page.fill("#name", "Sunrise Yoga Loft")
    assert page.input_value("#slug") == "sunrise-yoga-loft"
    page.wait_for_selector(".slug-status.ok")
    assert page.is_visible("[data-dirty-note]")
    page.fill("#google_review_url", "https://g.page/r/TESTONLY-yoga/review")
    page.fill("#owner_email", "studio@yoga.example.com")
    page.fill("#accent", "#0F766E")
    page.dispatch_event("#accent", "input")
    assert page.evaluate("getComputedStyle(document.getElementById('preview')).getPropertyValue('--brand').trim()") == "#0F766E"
    assert page.inner_text("#preview-name") == "Sunrise Yoga Loft"
    page.click("button:has-text('Create business')")
    page.wait_for_url("**/admin/businesses/*?notice=created")
    assert "Business created" in page.inner_text(".alert-success")
    page.click("button:has-text('Copy')")
    assert page.evaluate("navigator.clipboard.readText()").endswith("/r/sunrise-yoga-loft")
    assert page.locator(".toast").first.is_visible()
    assert rows(server, "SELECT accent, owner_email FROM businesses WHERE slug='sunrise-yoga-loft'") == [("#0F766E", "studio@yoga.example.com")]


def test_slug_conflict_feedback(make_page):
    page = make_page(1280, 900, login=ADMIN)
    page.goto("/admin/businesses/new")
    page.fill("#name", "MakeIt Digital Media")
    page.wait_for_selector(".slug-status.bad")
    assert "makeit-digital-media-2" in page.inner_text("#slug-status")


def test_server_validation_errors_shown_inline(make_page):
    page = make_page(1280, 900, login=ADMIN)
    page.goto("/admin/businesses/new")
    page.fill("#name", "Bad Link Shop")
    page.fill("#google_review_url", "https://not-google.example/review")
    page.click("button:has-text('Create business')")
    page.wait_for_selector("#google_review_url-error")
    assert page.get_attribute("#google_review_url", "aria-invalid") == "true"


def test_deactivate_requires_confirmation(make_page, server):
    page = make_page(1280, 900, login=ADMIN)
    page.goto("/admin/businesses?q=chai")
    page.click("button[title='Deactivate']")
    dialog = page.locator("#confirm-dialog")
    dialog.wait_for(state="visible")
    page.click("#confirm-dialog button[value='cancel']")
    assert rows(server, "SELECT active FROM businesses WHERE slug='chai-point-cafe'") == [(1,)]
    page.click("button[title='Deactivate']")
    page.click("#confirm-ok")
    page.wait_for_url("**notice=deactivated*")
    assert rows(server, "SELECT active FROM businesses WHERE slug='chai-point-cafe'") == [(0,)]
    page.click("button[title='Activate']")
    page.wait_for_url("**notice=activated*")


def test_suggestion_editor_add_move_remove(make_page):
    page = make_page(1280, 900, login=ADMIN)
    page.goto("/admin/businesses/2/suggestions")
    before = page.locator("[data-sugg]").count()
    page.click("[data-add-sugg]")
    new = page.locator("[data-sugg]").last
    new.locator("input[name=title]").fill("Gentle hands")
    new.locator("textarea[name=text]").fill("The therapist was gentle and checked in on me often.")
    new.locator("[data-move='-1']").click()
    assert page.locator("[data-sugg]").nth(before - 1).locator("input[name=title]").input_value() == "Gentle hands"
    page.locator("[data-sugg]").first.locator("[data-remove]").click()
    page.click("button:has-text('Save suggestions')")
    page.wait_for_url("**notice=suggestions")
    assert page.locator("[data-sugg]").count() == before
    page.goto("/r/bloom-beauty-studio")
    page.click('[data-rating="5"]')
    page.click("button:has-text('Show')") if page.locator(".rv-more").count() else None
    assert "Gentle hands" in page.inner_text("[data-options]")


def test_mobile_navigation_drawer(make_page):
    page = make_page(390, 844, login=ADMIN)
    page.goto("/admin")
    assert not page.locator("#sidebar").is_visible() or page.evaluate(
        "document.getElementById('sidebar').getBoundingClientRect().right <= 0")
    page.click("[data-nav-toggle]")
    page.wait_for_timeout(300)
    assert page.get_attribute("[data-nav-toggle]", "aria-expanded") == "true"
    assert page.evaluate("document.getElementById('sidebar').getBoundingClientRect().left") >= 0
    page.keyboard.press("Escape")
    assert page.get_attribute("[data-nav-toggle]", "aria-expanded") == "false"


def test_owner_isolated_in_browser(make_page):
    page = make_page(1280, 900, login=OWNER)
    assert "Bloom" not in page.inner_text("body")
    assert page.goto("/app/businesses/2/feedback").status == 404
    assert page.goto("/admin").status == 403
    page.goto("/app/feedback/2")
    assert "Retry email now" in page.inner_text("body")
