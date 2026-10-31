from sqlalchemy import func, select

from app.db import SessionLocal
from app.models import AuditLog, Business, ReviewSuggestion
from conftest import add_feedback, csrf_from, make_business

VALID = {"name": "MakeIt Digital Media", "slug": "makeit-digital-media", "industry": "digital_marketing",
         "google_review_url": "https://g.page/r/CdEx123/review", "website": "https://makeit.example",
         "owner_email": "Owner@MakeIt.example", "accent": "#4f46e5", "location": "Pune", "active": "on"}


def create(admin, **overrides):
    token = csrf_from(admin.get("/admin/businesses/new").text)
    return admin.post("/admin/businesses/new", data={"csrf_token": token, **VALID, **overrides}, follow_redirects=False)


def test_create_business_seeds_suggestions_and_audits(admin):
    r = create(admin)
    assert r.status_code == 303 and "notice=created" in r.headers["location"]
    with SessionLocal() as db:
        b = db.scalar(select(Business).where(Business.slug == "makeit-digital-media"))
        assert b.owner_email == "owner@makeit.example" and b.accent == "#4F46E5" and b.active
        texts = [s.text for s in b.suggestions]
        assert texts and all("{business}" not in t and "[" not in t for t in texts)
        assert any("MakeIt Digital Media" in t for t in texts)
        assert db.scalar(select(AuditLog.action).where(AuditLog.target_id == b.id)) == "business.created"
    detail = admin.get(r.headers["location"])
    assert detail.status_code == 200 and "Business created" in detail.text
    assert "https://reviews.example.test/r/makeit-digital-media" in detail.text


def test_minimal_business_only_needs_name_and_slug(admin):
    r = create(admin, google_review_url="", website="", owner_email="", location="", accent="")
    assert r.status_code == 303


def test_validation_errors_are_field_specific(admin):
    r = create(admin, name="X", slug="Bad Slug", google_review_url="https://evil.example/review",
               website="http://insecure.example", owner_email="not-an-email", accent="blue", industry="weapons")
    assert r.status_code == 422
    for msg in ("Enter the business name", "lowercase letters", "official https:// link",
                "full https:// address", "valid email", "six-digit hex", "Choose an industry"):
        assert msg in r.text, msg
    assert 'aria-invalid="true"' in r.text


def test_duplicate_and_reserved_slugs(admin):
    assert create(admin).status_code == 303
    dup = create(admin, name="Another")
    assert dup.status_code == 422 and "makeit-digital-media-2" in dup.text
    assert "reserved" in create(admin, slug="admin").text


def test_slug_check_api(admin):
    create(admin)
    assert admin.get("/admin/api/slug?name=MakeIt Digital Media").json()["slug"] == "makeit-digital-media-2"
    r = admin.get("/admin/api/slug?slug=makeit-digital-media").json()
    assert r == {"slug": "makeit-digital-media", "valid": True, "available": False, "suggestion": "makeit-digital-media-2"}
    assert admin.get("/admin/api/slug?slug=Bad--").json()["valid"] is False
    assert admin.get("/admin/api/slug?slug=fresh-one").json()["available"] is True


def test_edit_business_keeps_slug_permanent(admin):
    bid = make_business("Cafe Blue", "cafe-blue")
    page = admin.get(f"/admin/businesses/{bid}/edit")
    assert 'readonly' in page.text
    r = admin.post(f"/admin/businesses/{bid}/edit", data={"csrf_token": csrf_from(page.text), **VALID,
                                                          "name": "Cafe Blue & Co", "slug": "hijack"}, follow_redirects=False)
    assert r.status_code == 303
    with SessionLocal() as db:
        b = db.get(Business, bid)
        assert b.slug == "cafe-blue" and b.name == "Cafe Blue & Co"
        assert "name" in db.scalar(select(AuditLog.detail).where(AuditLog.action == "business.updated"))


def test_activation_controls_public_page(admin, client):
    bid = make_business("Cafe", "cafe")
    token = csrf_from(admin.get(f"/admin/businesses/{bid}").text)
    r = admin.post(f"/admin/businesses/{bid}/status", data={"csrf_token": token, "active": "0"}, follow_redirects=False)
    assert "notice=deactivated" in r.headers["location"]
    page = admin.get("/r/cafe")
    assert page.status_code == 404 and "paused" in page.text
    assert admin.post("/api/r/cafe/feedback", json={"rating": 1, "message": "x" * 20, "token": "t"}).status_code == 404
    admin.post(f"/admin/businesses/{bid}/status", data={"csrf_token": token, "active": "1"})
    assert admin.get("/r/cafe").status_code == 200


def test_status_next_param_cannot_redirect_offsite(admin):
    bid = make_business("Cafe", "cafe")
    token = csrf_from(admin.get("/admin").text)
    r = admin.post(f"/admin/businesses/{bid}/status", data={"csrf_token": token, "active": "0", "next": "https://evil.example"},
                   follow_redirects=False)
    assert r.headers["location"].startswith(f"/admin/businesses/{bid}")


def test_search_filter_and_pagination(admin):
    for i in range(17):
        make_business(f"Shop {i:02d}", f"shop-{i:02d}", active=i % 2 == 0)
    make_business("Zeta Salon", "zeta-salon", owner_email="boss@zeta.example")
    page1 = admin.get("/admin/businesses")
    assert "Showing" in page1.text and "of <span class=\"num\">18</span>" in page1.text and "Page 1 of 2" in page1.text
    assert "Zeta Salon" in admin.get("/admin/businesses?q=boss@zeta").text
    assert "Shop 01" not in admin.get("/admin/businesses?status=active&q=shop").text
    assert "Shop 01" in admin.get("/admin/businesses?status=inactive&q=shop").text
    # LIKE wildcards are treated literally.
    assert "No businesses match" in admin.get("/admin/businesses?q=%25%25").text


def test_delete_requires_exact_slug(admin):
    bid = make_business("Cafe", "cafe")
    add_feedback(bid)
    token = csrf_from(admin.get(f"/admin/businesses/{bid}").text)
    assert admin.post(f"/admin/businesses/{bid}/delete", data={"csrf_token": token, "confirm": "caf"}).status_code == 400
    r = admin.post(f"/admin/businesses/{bid}/delete", data={"csrf_token": token, "confirm": "cafe"}, follow_redirects=False)
    assert r.status_code == 303
    with SessionLocal() as db:
        assert db.get(Business, bid) is None
        assert db.scalar(select(func.count(ReviewSuggestion.id))) == 0


def test_suggestions_edit_validation_and_reset(admin, client):
    bid = make_business("Cafe", "cafe", industry="restaurant")
    page = admin.get(f"/admin/businesses/{bid}/suggestions")
    token = csrf_from(page.text)
    bad = admin.post(f"/admin/businesses/{bid}/suggestions", data={"csrf_token": token, "title": ["Food"], "category": [""],
                                                                    "text": ["The [dish] was great at this place."]})
    assert bad.status_code == 422 and "placeholder" in bad.text
    ok = admin.post(f"/admin/businesses/{bid}/suggestions", follow_redirects=False, data={
        "csrf_token": token, "title": ["Great coffee", "Kind staff"], "category": ["Drinks", ""],
        "text": ["The coffee was rich and served hot.", "The staff were kind and quick to help."]})
    assert ok.status_code == 303
    public = client.get("/r/cafe").text
    assert "The coffee was rich and served hot." in public and "Kind staff" in public
    admin.post(f"/admin/businesses/{bid}/suggestions/reset", data={"csrf_token": token})
    with SessionLocal() as db:
        assert len(db.get(Business, bid).suggestions) > 2


def test_owner_access_management(admin, client):
    bid = make_business("Cafe", "cafe")
    token = csrf_from(admin.get(f"/admin/businesses/{bid}").text)
    weak = admin.post(f"/admin/businesses/{bid}/owners", data={"csrf_token": token, "email": "o@example.com", "password": "short"})
    assert weak.status_code == 422 and "12 characters" in weak.text
    r = admin.post(f"/admin/businesses/{bid}/owners", follow_redirects=False,
                   data={"csrf_token": token, "email": "o@example.com", "name": "Olivia", "password": "Owner-Password-123"})
    assert r.status_code == 303
    dup = admin.post(f"/admin/businesses/{bid}/owners", data={"csrf_token": token, "email": "o@example.com"})
    assert "already has access" in dup.text
    assert "o@example.com" in admin.get(f"/admin/businesses/{bid}").text
