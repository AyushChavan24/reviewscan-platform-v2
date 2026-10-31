import pytest

from app.config import DEV_SECRET, Settings, normalize_database_url
from app.security import (
    google_review_url_ok,
    hash_password,
    https_url_ok,
    safe_next_path,
    slugify,
    verify_password,
)
from conftest import csrf_from, make_business


# ---- configuration

def test_database_url_normalisation():
    assert normalize_database_url("postgres://u:p@h:5432/db") == "postgresql+psycopg://u:p@h:5432/db"
    assert normalize_database_url("postgresql://u:p@h/db") == "postgresql+psycopg://u:p@h/db"
    assert normalize_database_url("postgresql+psycopg://u@h/db") == "postgresql+psycopg://u@h/db"
    assert normalize_database_url("sqlite:///./x.db") == "sqlite:///./x.db"


def test_render_external_url_fallback_and_secure_cookie():
    s = Settings(_env_file=None, public_base_url="", render_external_url="https://reviewscan.onrender.com/",
                 session_secure=None)
    assert s.public_base_url == "https://reviewscan.onrender.com" and s.session_secure is True


def test_production_rejects_unsafe_settings():
    with pytest.raises(ValueError) as info:
        Settings(_env_file=None, environment="production", secret_key=DEV_SECRET,
                 public_base_url="http://localhost:8000", database_url="sqlite:///x.db")
    msg = str(info.value)
    assert "SECRET_KEY" in msg and "PUBLIC_BASE_URL" in msg and "PostgreSQL" in msg


def test_production_accepts_safe_settings():
    s = Settings(_env_file=None, environment="production", secret_key="x" * 48,
                 public_base_url="https://reviews.example.com", database_url="postgres://u:p@db/rs",
                 session_secure=None)
    assert s.session_secure is True and s.database_url.startswith("postgresql+psycopg://")


# ---- validators

@pytest.mark.parametrize("url,ok", [
    ("https://g.page/r/CdEx/review", True), ("https://search.google.com/local/writereview?placeid=X", True),
    ("https://maps.app.goo.gl/abc", True), ("https://www.google.com/maps/place/x", True),
    ("http://g.page/r/x", False), ("https://g.page.evil.com/r", False), ("https://evilgoogle.com/x", False),
    ("https://user:pw@g.page/r", False), ("javascript:alert(1)", False), ("https://g.page:8443/r", False),
    ("https://g.page/r x", False), ("", False),
])
def test_google_review_url_validation(url, ok):
    assert google_review_url_ok(url) is ok


@pytest.mark.parametrize("url,ok", [("", True), ("https://example.com", True), ("http://example.com", False),
                                    ("javascript:alert(1)", False), ("https://localhost", False), ("https://a b.com", False)])
def test_https_url_validation(url, ok):
    assert https_url_ok(url) is ok


def test_slugify_and_next_paths():
    assert slugify("  Café Délice & Co!! ") == "cafe-delice-co"
    assert safe_next_path("/admin/qr") == "/admin/qr"
    for bad in ("//evil", "https://evil", "/\\evil", "", None, "/x\x00"):
        assert safe_next_path(bad) == "/dashboard"


def test_password_policy_and_hashing():
    for weak in ("short", "aaaaaaaaaaaaaaaa"):
        with pytest.raises(ValueError):
            hash_password(weak)
    with pytest.raises(ValueError):
        hash_password("ayushchavan-2024!", "ayushchavan@example.com")
    h = hash_password("A-much-better-passphrase")
    assert h.startswith("$argon2id$")
    assert verify_password(h, "A-much-better-passphrase") and not verify_password(h, "nope")
    assert not verify_password(None, "anything") and not verify_password("garbage", "x")


# ---- HTTP hardening

def test_security_headers(client):
    make_business("Cafe", "cafe")
    h = client.get("/r/cafe").headers
    csp = h["content-security-policy"]
    assert "script-src 'self'" in csp and "frame-ancestors 'none'" in csp and "unsafe-inline" not in csp
    assert h["x-frame-options"] == "DENY" and h["x-content-type-options"] == "nosniff"
    assert client.get("/login").headers["cache-control"] == "no-store"


def test_cross_origin_post_blocked(admin):
    token = csrf_from(admin.get("/admin/businesses/new").text)
    r = admin.post("/admin/businesses/new", data={"csrf_token": token, "name": "X"}, headers={"origin": "https://evil.example"})
    assert r.status_code == 403
    pub = admin.post("/api/r/x/feedback", json={}, headers={"origin": "https://evil.example"})
    assert pub.status_code == 403


def test_stored_xss_is_escaped_everywhere(admin, client):
    payload = '<img src=x onerror=alert(1)>"</script>'
    bid = make_business(payload, "xss", location=payload, welcome_message=payload)
    for page in (client.get("/r/xss").text, admin.get(f"/admin/businesses/{bid}").text, admin.get("/admin/businesses").text):
        assert "<img src=x" not in page and "</script>\"" not in page


def test_html_error_pages_do_not_leak_internals(client):
    r = client.get("/definitely-missing")
    assert r.status_code == 404 and "Page not found" in r.text and "Traceback" not in r.text
    api = client.get("/api/r/missing/feedback")
    assert api.status_code in (404, 405)


def test_health_endpoints(client):
    assert client.get("/healthz").json() == {"status": "ok"}
    assert client.get("/readyz").json() == {"status": "ok"}
    assert client.get("/robots.txt").text.startswith("User-agent")
