"""Behaviour of the Cloudflare Worker over HTTP, against local workerd + D1."""
import re
import time

import pytest

from conftest import ADMIN_EMAIL, PASSWORD, SETUP_TOKEN, create_business, csrf_from, form_token, grant_owner, login, new_client, submit, unique


# ---------------------------------------------------------------- health & setup

def test_health_endpoints(server):
    c = new_client(server)
    assert c.get("/healthz").json() == {"status": "ok"}
    assert c.get("/readyz").json() == {"status": "ok"}
    assert c.get("/robots.txt").text.startswith("User-agent")


def test_setup_is_closed_once_an_admin_exists(server):
    c = new_client(server)
    assert c.get("/setup").status_code == 404
    r = c.post("/setup", data={"token": SETUP_TOKEN, "email": "second@example.com", "password": PASSWORD, "confirm": PASSWORD})
    assert r.status_code == 404
    rows = server.query("SELECT email, role, password_hash FROM users WHERE role = 'admin'")
    assert len(rows) == 1 and rows[0]["email"] == ADMIN_EMAIL
    assert rows[0]["password_hash"].startswith("pbkdf2_sha256$100000$")
    assert server.query("SELECT action FROM audit_logs WHERE action = 'admin.setup'")


def test_static_assets_served_with_cache_headers(server):
    c = new_client(server)
    r = c.get("/static/css/ui.css")
    assert r.status_code == 200 and "text/css" in r.headers["content-type"]
    assert "max-age" in r.headers.get("cache-control", "")
    assert c.get("/static/icons.svg").status_code == 200


# ---------------------------------------------------------------- authentication

def test_login_sets_hardened_session_cookie(server):
    c = new_client(server)
    r = login(c, ADMIN_EMAIL)
    assert r.status_code == 303 and r.headers["location"] == "/dashboard"
    cookie = r.headers["set-cookie"]
    assert "rs_session=" in cookie and "HttpOnly" in cookie and "SameSite=Lax" in cookie
    assert c.get("/dashboard").headers["location"] == "/admin"
    # The session survives a "browser refresh" (new request with the same cookie).
    assert c.get("/admin").status_code == 200


def test_wrong_password_and_unknown_user_look_identical(server):
    a = login(new_client(server), ADMIN_EMAIL, "wrong-password-123")
    b = login(new_client(server), "nobody@example.com", "wrong-password-123")
    assert a.status_code == b.status_code == 401
    assert "don&#39;t match" in a.text and "don&#39;t match" in b.text


def test_login_requires_prelogin_token(server):
    r = new_client(server).post("/login", data={"email": ADMIN_EMAIL, "password": PASSWORD, "prelogin": "forged"})
    assert r.status_code == 400


def test_login_throttled_per_email(server, admin):
    email = f"{unique('throttle')}@example.com"
    biz = create_business(admin)
    grant_owner(admin, biz["id"], email)
    for _ in range(5):
        login(new_client(server), email, "nope-nope-nope-1")
    assert login(new_client(server), email).status_code == 429  # correct password, still throttled


def test_logout_requires_csrf_and_ends_session(server):
    c = new_client(server)
    login(c, ADMIN_EMAIL)
    token = csrf_from(c.get("/admin").text)
    assert c.post("/logout", data={"csrf_token": "bad"}).status_code == 403
    assert c.post("/logout", data={"csrf_token": token}).status_code == 303
    assert c.get("/admin").headers["location"].startswith("/login")


def test_unauthenticated_redirect_keeps_safe_next(server):
    c = new_client(server)
    r = c.get("/admin/businesses?q=x")
    assert r.status_code == 303 and r.headers["location"] == "/login?next=/admin/businesses%3Fq%3Dx"
    assert login(c, ADMIN_EMAIL, next_path="/admin/qr").headers["location"] == "/admin/qr"
    for evil in ("https://evil.example", "//evil.example", "/\\evil.example"):
        assert login(new_client(server), ADMIN_EMAIL, next_path=evil).headers["location"] == "/dashboard"


def test_api_requires_auth_as_json(server):
    r = new_client(server).get("/admin/api/slug?name=x", headers={"accept": "application/json"})
    assert r.status_code == 401 and r.json()["error"]


def test_password_change_revokes_sessions(server, admin):
    biz = create_business(admin)
    email = f"{unique('pw')}@example.com"
    grant_owner(admin, biz["id"], email)
    c, other = new_client(server), new_client(server)
    login(c, email)
    login(other, email)
    token = csrf_from(c.get("/account").text)
    weak = c.post("/account/password", data={"csrf_token": token, "current_password": PASSWORD, "new_password": "short", "confirm_password": "short"})
    assert weak.status_code == 400 and "12 characters" in weak.text
    ok = c.post("/account/password", data={"csrf_token": token, "current_password": PASSWORD, "new_password": "Another-Strong-Pass-7", "confirm_password": "Another-Strong-Pass-7"})
    assert ok.status_code == 303
    assert other.get("/app").status_code == 303  # signed out everywhere
    assert login(new_client(server), email, "Another-Strong-Pass-7").status_code == 303


# ---------------------------------------------------------------- businesses

def test_create_business_seeds_suggestions_and_audits(server, admin):
    slug = unique("makeit")
    r = admin.post("/admin/businesses/new", data={
        "csrf_token": csrf_from(admin.get("/admin/businesses/new").text), "name": "MakeIt Digital Media", "slug": slug,
        "industry": "digital_marketing", "google_review_url": "https://g.page/r/CdEx123/review", "owner_email": "Owner@MakeIt.Example.com",
        "accent": "#4f46e5", "active": "on"})
    assert r.status_code == 303 and "notice=created" in r.headers["location"]
    b = server.query("SELECT * FROM businesses WHERE slug = ?", slug)[0]
    assert b["owner_email"] == "owner@makeit.example.com" and b["accent"] == "#4F46E5" and b["active"] == 1
    texts = [x["text"] for x in server.query("SELECT text FROM review_suggestions WHERE business_id = ? ORDER BY position", b["id"])]
    assert len(texts) == 18 and any("MakeIt Digital Media" in t for t in texts)
    assert all("{" not in t and "[" not in t for t in texts)
    assert server.query("SELECT 1 FROM audit_logs WHERE action = 'business.created' AND target_id = ?", b["id"])
    page = admin.get(r.headers["location"]).text
    assert "Business created" in page and f"/r/{slug}" in page


def test_business_validation_errors(server, admin):
    token = csrf_from(admin.get("/admin/businesses/new").text)
    r = admin.post("/admin/businesses/new", data={"csrf_token": token, "name": "X", "slug": "Bad Slug", "google_review_url": "https://evil.example/review",
                                                  "website": "http://insecure.example.com", "owner_email": "nope", "accent": "blue", "industry": "weapons"})
    assert r.status_code == 422
    for msg in ("Enter the business name", "lowercase letters", "official https:// link", "full https:// address", "valid email", "six-digit hex", "Choose an industry"):
        assert msg in r.text, msg
    assert 'aria-invalid="true"' in r.text


def test_duplicate_reserved_slugs_and_slug_api(server, admin):
    biz = create_business(admin)
    token = csrf_from(admin.get("/admin/businesses/new").text)
    dup = admin.post("/admin/businesses/new", data={"csrf_token": token, "name": "Dup", "slug": biz["slug"]})
    assert dup.status_code == 422 and f"{biz['slug']}-2" in dup.text
    assert "reserved" in admin.post("/admin/businesses/new", data={"csrf_token": token, "name": "Reserved", "slug": "admin"}).text
    api = admin.get(f"/admin/api/slug?slug={biz['slug']}").json()
    assert api == {"slug": biz["slug"], "valid": True, "available": False, "suggestion": f"{biz['slug']}-2"}
    assert admin.get("/admin/api/slug?slug=Bad--").json()["valid"] is False


def test_edit_keeps_slug_permanent(server, admin):
    biz = create_business(admin)
    token = csrf_from(admin.get(f"/admin/businesses/{biz['id']}/edit").text)
    r = admin.post(f"/admin/businesses/{biz['id']}/edit", data={"csrf_token": token, "name": "Renamed & Co", "slug": "hijack", "industry": "retail", "accent": "#0F766E", "active": "on"})
    assert r.status_code == 303
    row = server.query("SELECT slug, name, industry FROM businesses WHERE id = ?", biz["id"])[0]
    assert row == {"slug": biz["slug"], "name": "Renamed & Co", "industry": "retail"}
    assert "name" in server.query("SELECT detail FROM audit_logs WHERE action = 'business.updated' AND target_id = ?", biz["id"])[0]["detail"]


def test_healthcare_business_type_tags_edit_and_grounded_generation(server, admin):
    form = admin.get("/admin/businesses/new").text
    assert '/static/js/app.js?v=3.1.0' in form
    assert '<option value="healthcare">Healthcare</option>' in form
    for label in ("Skin &amp; Hair Clinic", "Hair Transplant Clinic", "Dental Clinic", "General Medical Clinic",
                  "Dermatology Clinic", "Other Healthcare Service"):
        assert label in form

    token = csrf_from(form)
    invalid = admin.post("/admin/businesses/new", data={"csrf_token": token, "name": "Health Clinic", "slug": unique("health-invalid"),
                                                        "industry": "healthcare", "business_type": "spa", "accent": "#5036F5"})
    assert invalid.status_code == 422 and "Choose a healthcare business type" in invalid.text

    biz = create_business(admin, name="Clear Care Clinic", industry="healthcare", business_type="skin_hair_clinic")
    row = server.query("SELECT industry, business_type FROM businesses WHERE id = ?", biz["id"])[0]
    assert row == {"industry": "healthcare", "business_type": "skin_hair_clinic"}
    assert len(server.query("SELECT id FROM review_suggestions WHERE business_id = ?", biz["id"])) == 8

    public = new_client(server).get(f"/r/{biz['slug']}").text
    for heading in ("Consultation", "Staff", "Clinic", "Service", "Improvements"):
        assert f"<legend>{heading}</legend>" in public
    for tag in ("Doctor explained clearly", "Helpful reception", "Clean clinic", "Good follow-up",
                "Long waiting time", "Appointment delays", "Communication could improve", "Pricing concerns"):
        assert tag in public
    assert "Loved the result" not in public

    c = new_client(server)
    body = {"rating": 3, "tags": ["Doctor explained clearly", "Pricing concerns"], "comments": "", "length": "short",
            "regenerate": False, "token": form_token(biz["slug"])}
    generated = c.post(f"/api/r/{biz['slug']}/generate", json=body)
    assert generated.status_code == 200, generated.text
    review = generated.json()["review"].lower()
    assert "doctor explained clearly" in review and "pricing concerns" in review
    for unsupported in ("diagnosis", "treatment", "cured", "successful procedure", "patient"):
        assert unsupported not in review
    rejected = c.post(f"/api/r/{biz['slug']}/generate", json={**body, "tags": ["Loved the result", "Clean clinic"]})
    assert rejected.status_code == 422

    edit_token = csrf_from(admin.get(f"/admin/businesses/{biz['id']}/edit").text)
    edited = admin.post(f"/admin/businesses/{biz['id']}/edit", data={"csrf_token": edit_token, "name": "Clear Care Clinic",
        "industry": "healthcare", "business_type": "dental_clinic", "accent": "#5036F5", "active": "on"})
    assert edited.status_code == 303
    assert server.query("SELECT business_type FROM businesses WHERE id = ?", biz["id"])[0]["business_type"] == "dental_clinic"

    edit_token = csrf_from(admin.get(f"/admin/businesses/{biz['id']}/edit").text)
    changed_industry = admin.post(f"/admin/businesses/{biz['id']}/edit", data={"csrf_token": edit_token, "name": "Clear Care Clinic",
        "industry": "retail", "business_type": "dental_clinic", "accent": "#5036F5", "active": "on"})
    assert changed_industry.status_code == 303
    assert server.query("SELECT business_type FROM businesses WHERE id = ?", biz["id"])[0]["business_type"] == ""


def test_activation_controls_public_page(server, admin):
    biz = create_business(admin)
    token = csrf_from(admin.get(f"/admin/businesses/{biz['id']}").text)
    r = admin.post(f"/admin/businesses/{biz['id']}/status", data={"csrf_token": token, "active": "0", "next": "https://evil.example"})
    assert r.headers["location"].startswith(f"/admin/businesses/{biz['id']}?notice=deactivated")
    paused = new_client(server).get(f"/r/{biz['slug']}")
    assert paused.status_code == 404 and "paused" in paused.text
    assert submit(new_client(server), biz["slug"]).status_code == 404
    admin.post(f"/admin/businesses/{biz['id']}/status", data={"csrf_token": token, "active": "1"})
    assert new_client(server).get(f"/r/{biz['slug']}").status_code == 200


def test_search_tabs_and_pagination(server, admin):
    tag = unique("srch")
    for i in range(17):
        create_business(admin, name=f"{tag} shop {i:02d}", slug=f"{tag}-{i:02d}")
    page1 = admin.get(f"/admin/businesses?q={tag}")
    assert 'of <b class="num">17</b>' in page1.text and "Page 1 of 2" in page1.text
    assert "No businesses match" in admin.get("/admin/businesses?q=%25%25%25zz").text  # LIKE wildcards are literal


def test_archive_requires_exact_slug_and_preserves_records(server, admin):
    biz = create_business(admin)
    submit(new_client(server), biz["slug"], message="Feedback that will be deleted with the business.")
    token = csrf_from(admin.get(f"/admin/businesses/{biz['id']}").text)
    assert admin.post(f"/admin/businesses/{biz['id']}/delete", data={"csrf_token": token, "confirm": "nope"}).status_code == 400
    assert admin.post(f"/admin/businesses/{biz['id']}/delete", data={"csrf_token": token, "confirm": biz["slug"]}).status_code == 303
    row = server.query("SELECT active, archived_at FROM businesses WHERE id = ?", biz["id"])[0]
    assert row["active"] == 0 and row["archived_at"]
    assert server.query("SELECT id FROM feedback WHERE business_id = ?", biz["id"])
    assert new_client(server).get(f"/r/{biz['slug']}").status_code == 404


def test_suggestions_editor(server, admin):
    biz = create_business(admin, industry="restaurant")
    url = f"/admin/businesses/{biz['id']}/suggestions"
    token = csrf_from(admin.get(url).text)
    bad = admin.post(url, data={"csrf_token": token, "title": ["Food"], "category": [""], "text": ["The [dish] was great at this place."]})
    assert bad.status_code == 422 and "placeholder" in bad.text
    ok = admin.post(url, data={"csrf_token": token, "title": ["Great coffee", "Kind staff"], "category": ["Drinks", ""],
                               "text": ["The coffee was rich and served hot.", "The staff were kind and quick to help."]})
    assert ok.status_code == 303
    stored = server.query("SELECT title, text FROM review_suggestions WHERE business_id = ? ORDER BY position", biz["id"])
    assert stored[0]["text"] == "The coffee was rich and served hot." and stored[1]["title"] == "Kind staff"
    admin.post(f"{url}/reset", data={"csrf_token": token})
    assert len(server.query("SELECT id FROM review_suggestions WHERE business_id = ?", biz["id"])) == 8


# ---------------------------------------------------------------- customer feedback

@pytest.mark.parametrize("rating", [1, 2, 3, 4, 5])
def test_feedback_saved_for_every_rating(server, admin, rating):
    biz = create_business(admin)
    r = submit(new_client(server), biz["slug"], rating=rating, message=f"Rating {rating}: the service could improve.", name=" Sam  Lee ",
               email="Sam@Example.com", phone="+91 98765 43210", topics=["wait", "staff", "bogus"])
    assert r.status_code == 200 and r.json()["ok"] is True
    row = server.query("SELECT * FROM feedback WHERE business_id = ?", biz["id"])[0]
    assert row["rating"] == rating and row["name"] == "Sam Lee" and row["email"] == "Sam@example.com"
    assert row["phone"] == "+91 98765 43210" and row["topics"] == "wait,staff" and len(row["ip_hash"]) == 43


def test_review_page_markup_has_no_gating(server, admin):
    biz = create_business(admin, name="Cafe <Blue>")
    page = new_client(server).get(f"/r/{biz['slug']}").text
    for n in range(1, 6):
        assert f'data-rating="{n}"' in page
    assert "Copy Review &amp; Open Google" in page and "All ratings can continue to Google" in page
    assert "Open Google Reviews" in page and "https://g.page/r/TESTONLY/review" in page
    assert 'data-step="feedback"' not in page
    assert "Cafe &lt;Blue&gt;" in page and "<Blue>" not in page


@pytest.mark.parametrize("rating", [1, 2, 3, 4, 5])
def test_ai_review_generation_is_available_for_every_rating(server, admin, rating):
    biz = create_business(admin, industry="restaurant")
    c = new_client(server)
    r = c.post(f"/api/r/{biz['slug']}/generate", json={
        "rating": rating,
        "tags": ["Delicious food", "Friendly staff"],
        "comments": "",
        "length": "short",
        "regenerate": False,
        "token": form_token(biz["slug"]),
    })
    assert r.status_code == 200, r.text
    assert len(r.json()["review"]) >= 20
    usage = server.query("SELECT status, model_identifier FROM ai_usage WHERE business_id = ?", biz["id"])
    assert usage[-1]["status"] == "success" and usage[-1]["model_identifier"].startswith("@cf/")


def test_ai_generation_validates_grounding_input_and_preserves_negative_details(server, admin):
    biz = create_business(admin, industry="restaurant")
    c = new_client(server)
    base = {"rating": 1, "length": "short", "regenerate": False, "token": form_token(biz["slug"])}
    assert c.post(f"/api/r/{biz['slug']}/generate", json={**base, "tags": [], "comments": ""}).status_code == 422
    assert c.post(f"/api/r/{biz['slug']}/generate", json={**base, "tags": ["Invented option", "Friendly staff"], "comments": ""}).status_code == 422
    r = c.post(f"/api/r/{biz['slug']}/generate", json={**base, "tags": ["Long waiting time", "Food could be improved"], "comments": ""})
    assert r.status_code == 200
    text = r.json()["review"].lower()
    assert "waiting" in text and "improved" in text and "excellent" not in text
    draft = server.query("SELECT normalized_hash, fingerprint, metadata FROM review_drafts WHERE business_id = ?", biz["id"])[0]
    assert len(draft["normalized_hash"]) == 64 and "Long waiting time" not in draft["metadata"]


def test_ai_exact_duplicate_is_retried_and_monthly_quota_is_enforced(server, admin):
    biz = create_business(admin, industry="restaurant", monthly_ai_allowance="2")
    c = new_client(server)
    body = {"rating": 5, "tags": ["Delicious food", "Friendly staff"], "comments": "", "length": "short", "regenerate": False, "token": form_token(biz["slug"])}
    first = c.post(f"/api/r/{biz['slug']}/generate", json=body)
    second = c.post(f"/api/r/{biz['slug']}/generate", json={**body, "regenerate": True})
    assert first.status_code == second.status_code == 200
    assert first.json()["review"] != second.json()["review"]
    assert len(server.query("SELECT id FROM review_drafts WHERE business_id = ?", biz["id"])) == 2
    exhausted = c.post(f"/api/r/{biz['slug']}/generate", json=body)
    assert exhausted.status_code == 429 and "capacity" in exhausted.json()["error"]


@pytest.mark.parametrize("body,status,text", [
    ({"message": "too short"}, 422, "at least 10 characters"),
    ({"message": "   \n\n  short \t"}, 422, "at least 10 characters"),
    ({"email": "not-an-email"}, 422, "valid email"),
    ({"phone": "call me maybe"}, 422, "phone"),
    ({"message": "See http://a.example http://b.example http://c.example now"}, 422, "links"),
    ({"rating": 0}, 422, "star rating"),
    ({"rating": 6}, 422, "star rating"),
    ({"message": "x" * 3001}, 422, "3,000"),
    ({"token": "1793500000.forged"}, 400, "expired"),
])
def test_feedback_validation(server, admin, body, status, text):
    biz = create_business(admin)
    r = submit(new_client(server), biz["slug"], **body)
    assert r.status_code == status and text in r.json()["error"]
    assert not server.query("SELECT id FROM feedback WHERE business_id = ?", biz["id"])


def test_form_tokens_are_scoped_and_expire(server, admin):
    a, b = create_business(admin), create_business(admin)
    assert submit(new_client(server), a["slug"], token=form_token(b["slug"])).status_code == 400
    assert submit(new_client(server), a["slug"], token=form_token(a["slug"], age_seconds=90000)).status_code == 400


def test_honeypot_duplicates_and_rate_limit(server, admin):
    biz = create_business(admin)
    ip = "203.0.113.77"
    assert submit(new_client(server, ip), biz["slug"], website="https://spam.example").json() == {"ok": True}
    assert not server.query("SELECT id FROM feedback WHERE business_id = ?", biz["id"])
    assert submit(new_client(server, ip), biz["slug"]).status_code == 200
    again = submit(new_client(server, ip), biz["slug"])
    assert again.status_code == 200 and "already received" in again.json()["message"]
    for i in range(4):
        assert submit(new_client(server, ip), biz["slug"], message=f"Message number {i} about the visit.").status_code == 200
    blocked = submit(new_client(server, ip), biz["slug"], message="One more message about the visit.")
    assert blocked.status_code == 429 and "try again later" in blocked.json()["error"]
    assert submit(new_client(server, "203.0.113.78"), biz["slug"], message="A different visitor writes here.").status_code == 200
    assert len(server.query("SELECT id FROM feedback WHERE business_id = ?", biz["id"])) == 6


def test_unknown_business_and_private_feedback_never_public(server, admin):
    c = new_client(server)
    assert c.get("/r/does-not-exist").status_code == 404
    biz = create_business(admin)
    submit(c, biz["slug"], message="Private complaint about the bathroom.")
    assert "Private complaint" not in c.get(f"/r/{biz['slug']}").text
    fid = server.query("SELECT id FROM feedback WHERE business_id = ?", biz["id"])[0]["id"]
    assert c.get(f"/app/feedback/{fid}").status_code == 303


# ---------------------------------------------------------------- tenant isolation

@pytest.fixture
def tenants(server, admin):
    a, b = create_business(admin, name="Alpha Cafe"), create_business(admin, name="Beta Salon")
    submit(new_client(server), a["slug"], message="Alpha secret: the coffee machine was broken.")
    submit(new_client(server), b["slug"], message="Beta secret: my appointment started late.")
    fa = server.query("SELECT id FROM feedback WHERE business_id = ?", a["id"])[0]["id"]
    fb = server.query("SELECT id FROM feedback WHERE business_id = ?", b["id"])[0]["id"]
    email = f"{unique('alpha')}@example.com"
    grant_owner(admin, a["id"], email)
    c = new_client(server)
    assert login(c, email).status_code == 303
    return {"a": a["id"], "b": b["id"], "fa": fa, "fb": fb, "client": c, "email": email}


def test_owner_sees_only_own_data(tenants):
    home = tenants["client"].get("/app").text
    assert "Alpha secret" in home and "Beta secret" not in home and "Beta Salon" not in home


@pytest.mark.parametrize("path", [
    "/app/businesses/{b}/feedback", "/app/businesses/{b}/qr", "/app/businesses/{b}/qr.png", "/app/businesses/{b}/qr.svg",
    "/app/businesses/{b}/card.svg", "/app/businesses/{b}/card.pdf", "/app/businesses/{b}/sheet.pdf", "/app/feedback/{fb}",
    "/app/businesses/999999/feedback", "/app/feedback/999999",
])
def test_owner_gets_404_for_other_tenants(tenants, path):
    r = tenants["client"].get(path.format(**tenants))
    assert r.status_code == 404 and "Beta" not in r.text


def test_owner_cannot_mutate_or_use_admin(tenants):
    c = tenants["client"]
    token = csrf_from(c.get("/app").text)
    for action in ("retry", "read", "unread"):
        assert c.post(f"/app/feedback/{tenants['fb']}/{action}", data={"csrf_token": token}).status_code == 404
    assert c.post(f"/admin/feedback/{tenants['fb']}/delete", data={"csrf_token": token}).status_code == 403
    for path in ("/admin", "/admin/businesses", "/admin/businesses/new", f"/admin/businesses/{tenants['b']}", "/admin/audit", "/admin/feedback"):
        assert c.get(path).status_code == 403, path


def test_read_unread_and_admin_does_not_mark_read(server, admin, tenants):
    admin.get(f"/app/feedback/{tenants['fa']}")
    assert server.query("SELECT read_at FROM feedback WHERE id = ?", tenants["fa"])[0]["read_at"] is None
    tenants["client"].get(f"/app/feedback/{tenants['fa']}")
    assert server.query("SELECT read_at FROM feedback WHERE id = ?", tenants["fa"])[0]["read_at"]
    token = csrf_from(tenants["client"].get("/app").text)
    tenants["client"].post(f"/app/feedback/{tenants['fa']}/unread", data={"csrf_token": token})
    assert server.query("SELECT read_at FROM feedback WHERE id = ?", tenants["fa"])[0]["read_at"] is None


def test_removed_owner_is_signed_out(server, admin, tenants):
    uid = server.query("SELECT id FROM users WHERE email = ?", tenants["email"])[0]["id"]
    token = csrf_from(admin.get(f"/admin/businesses/{tenants['a']}").text)
    assert admin.post(f"/admin/businesses/{tenants['a']}/owners/{uid}/remove", data={"csrf_token": token}).status_code == 303
    assert tenants["client"].get("/app").status_code == 303
    assert server.query("SELECT active FROM users WHERE id = ?", uid)[0]["active"] == 0


# ---------------------------------------------------------------- security

def test_security_headers_and_csp(server, admin):
    biz = create_business(admin)
    h = new_client(server).get(f"/r/{biz['slug']}").headers
    csp = h["content-security-policy"]
    assert "script-src 'self'" in csp and "frame-ancestors 'none'" in csp and "unsafe-inline" not in csp
    assert h["x-frame-options"] == "DENY" and h["x-content-type-options"] == "nosniff"
    assert admin.get("/admin").headers["cache-control"] == "no-store"


def test_cross_origin_post_blocked(server, admin):
    token = csrf_from(admin.get("/admin/businesses/new").text)
    assert admin.post("/admin/businesses/new", data={"csrf_token": token, "name": "X"}, headers={"origin": "https://evil.example"}).status_code == 403
    assert new_client(server).post("/api/r/x/feedback", json={}, headers={"origin": "https://evil.example"}).status_code == 403


def test_stored_xss_escaped(server, admin):
    payload = '<img src=x onerror=alert(1)>"</script>'
    biz = create_business(admin, name="XSS " + payload[:40], location=payload, welcome_message=payload)
    for html in (new_client(server).get(f"/r/{biz['slug']}").text, admin.get(f"/admin/businesses/{biz['id']}").text, admin.get("/admin/businesses").text):
        assert "<img src=x" not in html and '</script>"' not in html


def test_error_pages_are_friendly(server):
    r = new_client(server).get("/definitely-missing")
    assert r.status_code == 404 and "Page not found" in r.text and "at " not in r.text.split("<body")[1][:40]


# ---------------------------------------------------------------- email

def latest_mail_to(server, rcpt):
    return [m for m in server.mailbox.messages() if rcpt in m["to"]]


def test_email_sent_to_correct_owner_with_escaping(server, admin):
    biz = create_business(admin, name="Mail <Test> Cafe")
    rcpt = f"owner-{biz['slug']}@example.com"
    submit(new_client(server), biz["slug"], rating=1, message="<script>alert('x')</script> cold food", name="Sam", email="sam@example.com")
    rows = server.wait_for("SELECT * FROM feedback WHERE business_id = ? AND email_status = 'sent'", biz["id"])
    assert rows and rows[0]["email_attempts"] == 1 and rows[0]["email_sent_at"]
    mail = latest_mail_to(server, rcpt)
    assert len(mail) == 1 and mail[0]["auth"] == "sender@example.com"
    import email as emaillib
    msg = emaillib.message_from_string(mail[0]["data"])
    assert msg["Reply-To"] == "<sam@example.com>" and "New private feedback (1/5)" in msg["Subject"]
    parts = {p.get_content_type(): p.get_payload(decode=True).decode() for p in msg.walk() if not p.is_multipart()}
    assert "&lt;script&gt;" in parts["text/html"] and "<script>" not in parts["text/html"]
    assert "Mail &lt;Test&gt; Cafe" in parts["text/html"]
    assert "<script>alert('x')</script> cold food" in parts["text/plain"]


def test_auth_failure_is_permanent_and_not_retried(server, admin):
    biz = create_business(admin)
    server.mailbox.set_mode("auth_fail")
    try:
        submit(new_client(server), biz["slug"], message="This one should fail permanently.")
        rows = server.wait_for("SELECT * FROM feedback WHERE business_id = ? AND email_status = 'failed'", biz["id"])
        assert rows and rows[0]["email_error_permanent"] == 1 and rows[0]["email_attempts"] == 1
        assert "sign-in was rejected" in rows[0]["email_error"]
        server.mailbox.set_mode("ok")
        # The cron sweeper must skip permanent failures.
        new_client(server).get("/cdn-cgi/local/scheduled")
        time.sleep(1.5)
        assert server.query("SELECT email_status FROM feedback WHERE id = ?", rows[0]["id"])[0]["email_status"] == "failed"
        # A person can retry after fixing the configuration.
        token = csrf_from(admin.get(f"/app/feedback/{rows[0]['id']}").text)
        r = admin.post(f"/app/feedback/{rows[0]['id']}/retry", data={"csrf_token": token})
        assert r.status_code == 303 and "notice=retried" in r.headers["location"]
        assert server.query("SELECT email_status FROM feedback WHERE id = ?", rows[0]["id"])[0]["email_status"] == "sent"
        assert admin.post(f"/app/feedback/{rows[0]['id']}/retry", data={"csrf_token": token}).status_code == 409
    finally:
        server.mailbox.set_mode("ok")


def test_temporary_failure_retried_by_cron(server, admin):
    biz = create_business(admin)
    rcpt = f"owner-{biz['slug']}@example.com"
    server.mailbox.set_mode("tempfail")
    try:
        r = submit(new_client(server), biz["slug"], message="Temporary failure then success.")
        assert r.status_code == 200  # the customer never waits for, or sees, email problems
        rows = server.wait_for("SELECT * FROM feedback WHERE business_id = ? AND email_status = 'failed'", biz["id"])
        assert rows and rows[0]["email_error_permanent"] == 0 and rows[0]["email_attempts"] == 2
        assert "temporarily unavailable" in rows[0]["email_error"]
        server.mailbox.set_mode("ok")
        new_client(server).get("/cdn-cgi/local/scheduled")
        sent = server.wait_for("SELECT * FROM feedback WHERE id = ? AND email_status = 'sent'", rows[0]["id"])
        assert sent and len(latest_mail_to(server, rcpt)) == 1
    finally:
        server.mailbox.set_mode("ok")


def test_no_owner_email_stays_pending(server, admin):
    biz = create_business(admin, owner_email="")
    submit(new_client(server), biz["slug"], message="Nobody to notify about this one.")
    rows = server.wait_for("SELECT * FROM feedback WHERE business_id = ? AND email_status = 'pending' AND email_error != ''", biz["id"])
    assert rows and "no owner notification email" in rows[0]["email_error"]


def test_logs_never_contain_secrets_or_messages(server):
    log = server.log_path.read_text(encoding="utf-8", errors="replace")
    for secret in ("fake-app-password-for-tests", "Alpha secret", "cold food", "Temporary failure then success"):
        assert secret not in log


# ---------------------------------------------------------------- sidebar preference & language

def test_sidebar_preference_and_language_cookie(server, admin):
    token = csrf_from(admin.get("/admin").text)
    r = admin.post("/ui/sidebar", json={"collapsed": True, "csrf": token})
    assert r.status_code == 200 and "rs_sb=1" in r.headers["set-cookie"]
    assert 'class="shell is-collapsed"' in admin.get("/admin").text
    admin.post("/ui/sidebar", json={"collapsed": False, "csrf": token})
    c = new_client(server)
    assert "rs_lang=mr" in c.post("/api/lang", json={"lang": "mr"}).headers["set-cookie"]
    biz = create_business(admin)
    assert "How was your experience?" in c.get(f"/r/{biz['slug']}").text


def test_admin_can_send_test_email_to_self_only(server, admin):
    token = csrf_from(admin.get("/account").text)
    r = admin.post("/account/test-email", data={"csrf_token": token})
    assert r.status_code == 200 and "accepted a test message" in r.text
    assert latest_mail_to(server, ADMIN_EMAIL)
    owner_biz = create_business(admin)
    email = f"{unique('nomail')}@example.com"
    grant_owner(admin, owner_biz["id"], email)
    c = new_client(server)
    login(c, email)
    r = c.post("/account/test-email", data={"csrf_token": csrf_from(c.get("/account").text)})
    assert r.status_code == 303 and not latest_mail_to(server, email)
