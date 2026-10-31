"""Captures screenshots of every major screen (docs/screenshots) and checks for horizontal overflow."""
import pytest

from conftest import shot

ADMIN = ("admin@reviewscan.test", "Admin-Password-2026")
OWNER = ("owner@makeit.test", "Owner-Password-2026")
VIEWPORTS = {"360": (360, 760), "390": (390, 844), "768": (768, 1024), "1440": (1440, 900)}

OVERFLOW_JS = "() => document.documentElement.scrollWidth - window.innerWidth"


def no_overflow(page, label):
    extra = page.evaluate(OVERFLOW_JS)
    assert extra <= 0, f"{label}: page is {extra}px wider than the viewport"


ADMIN_PAGES = [
    ("admin-dashboard", "/admin"),
    ("business-list", "/admin/businesses"),
    ("add-business", "/admin/businesses/new"),
    ("business-detail", "/admin/businesses/1"),
    ("edit-business", "/admin/businesses/1/edit"),
    ("qr-management", "/app/businesses/1/qr"),
    ("qr-index", "/admin/qr"),
    ("suggestions", "/admin/businesses/1/suggestions"),
    ("feedback-admin", "/admin/feedback"),
    ("feedback-detail", "/app/feedback/2"),
    ("activity-log", "/admin/audit"),
    ("account", "/account"),
]


@pytest.mark.parametrize("vp", VIEWPORTS)
def test_admin_pages(make_page, vp):
    w, h = VIEWPORTS[vp]
    page = make_page(w, h, login=ADMIN)
    for name, path in ADMIN_PAGES:
        page.goto(path)
        no_overflow(page, f"{path} @ {vp}")
        if vp in ("390", "1440"):
            shot(page, f"{name}-{vp}")


@pytest.mark.parametrize("vp", VIEWPORTS)
def test_owner_pages(make_page, vp):
    w, h = VIEWPORTS[vp]
    page = make_page(w, h, login=OWNER)
    for name, path in [("owner-dashboard", "/app"), ("owner-feedback", "/app/businesses/1/feedback"),
                       ("owner-feedback-detail", "/app/feedback/1"), ("owner-qr", "/app/businesses/1/qr")]:
        page.goto(path)
        no_overflow(page, f"{path} @ {vp}")
        if vp in ("390", "1440"):
            shot(page, f"{name}-{vp}")


@pytest.mark.parametrize("vp", VIEWPORTS)
def test_public_pages(make_page, vp):
    w, h = VIEWPORTS[vp]
    page = make_page(w, h)
    page.goto("/login")
    no_overflow(page, "login")
    if vp in ("390", "1440"):
        shot(page, f"login-{vp}")
    page.goto("/r/bloom-beauty-studio")
    no_overflow(page, "rating")
    if vp in ("360", "390", "1440"):
        shot(page, f"customer-rating-{vp}")
    page.click('[data-rating="5"]')
    page.wait_for_selector('[data-step="review"]:not([hidden])')
    page.click(".rv-option >> nth=0")
    no_overflow(page, "review")
    if vp in ("360", "390", "1440"):
        shot(page, f"customer-suggestions-{vp}")
    page.click(".rv-back >> visible=true")
    page.click('[data-rating="2"]')
    page.wait_for_selector('[data-step="feedback"]:not([hidden])')
    no_overflow(page, "feedback")
    if vp in ("360", "390", "1440"):
        shot(page, f"customer-feedback-{vp}")
    page.goto("/r/northwind-repairs")
    no_overflow(page, "unavailable")
    if vp == "390":
        shot(page, "customer-unavailable-390")
    page.goto("/does-not-exist")
    if vp == "390":
        shot(page, "error-404-390")
