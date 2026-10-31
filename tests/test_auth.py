from datetime import timedelta

from sqlalchemy import select, update

from app.db import SessionLocal
from app.models import LoginSession, User, utcnow
from conftest import PASSWORD, csrf_from, login, make_business, make_user, new_client


def test_login_success_sets_hardened_cookie(client):
    make_user("admin@example.com", "admin")
    r = login(client, "admin@example.com")
    assert r.status_code == 303 and r.headers["location"] == "/dashboard"
    cookie = r.headers["set-cookie"]
    assert "rs_session=" in cookie and "HttpOnly" in cookie and "SameSite=lax" in cookie.replace("Lax", "lax")
    assert client.get("/dashboard", follow_redirects=False).headers["location"] == "/admin"


def test_owner_lands_on_owner_area(client):
    bid = make_business("Cafe", "cafe")
    make_user("o@example.com", "owner", (bid,))
    login(client, "o@example.com")
    assert client.get("/dashboard", follow_redirects=False).headers["location"] == "/app"
    assert client.get("/app").status_code == 200


def test_wrong_password_and_unknown_user_same_message(client):
    make_user("admin@example.com", "admin")
    a = login(client, "admin@example.com", "wrong-password-123")
    b = login(client, "nobody@example.com", "wrong-password-123")
    assert a.status_code == b.status_code == 401
    assert "don&#39;t match" in a.text and "don&#39;t match" in b.text


def test_login_requires_prelogin_token(client):
    make_user("admin@example.com", "admin")
    r = client.post("/login", data={"email": "admin@example.com", "password": PASSWORD, "prelogin": "forged"})
    assert r.status_code == 400


def test_login_is_throttled(client):
    make_user("admin@example.com", "admin")
    for _ in range(5):
        login(client, "admin@example.com", "nope-nope-nope-1")
    r = login(client, "admin@example.com")  # correct password, still throttled
    assert r.status_code == 429


def test_disabled_user_cannot_login(client):
    make_user("off@example.com", "admin", active=False)
    assert login(client, "off@example.com").status_code == 401


def test_logout_requires_csrf_and_revokes_session(admin):
    token = csrf_from(admin.get("/admin").text)
    assert admin.post("/logout", data={"csrf_token": "bad"}).status_code == 403
    assert admin.post("/logout", data={"csrf_token": token}, follow_redirects=False).status_code == 303
    assert admin.get("/admin", follow_redirects=False).headers["location"].startswith("/login")


def test_expired_session_is_rejected(admin):
    with SessionLocal() as db:
        db.execute(update(LoginSession).values(expires_at=utcnow() - timedelta(minutes=1)))
        db.commit()
    assert admin.get("/admin", follow_redirects=False).status_code == 303


def test_unauthenticated_redirects_keep_safe_next(client):
    r = client.get("/admin/businesses?q=x", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/login?next=/admin/businesses%3Fq%3Dx"
    make_user("admin@example.com", "admin")
    assert login(client, "admin@example.com", next_path="/admin/qr").headers["location"] == "/admin/qr"


def test_open_redirect_is_blocked(client):
    make_user("admin@example.com", "admin")
    for evil in ("https://evil.example", "//evil.example", "/\\evil.example"):
        c = new_client()
        assert login(c, "admin@example.com", next_path=evil).headers["location"] == "/dashboard"


def test_api_requires_auth_as_json(client):
    r = client.get("/admin/api/slug?name=x", headers={"accept": "application/json"})
    assert r.status_code == 401 and r.json()["error"]


def test_owner_cannot_use_admin_area(client):
    bid = make_business("Cafe", "cafe")
    make_user("o@example.com", "owner", (bid,))
    login(client, "o@example.com")
    for path in ("/admin", "/admin/businesses", "/admin/businesses/new", f"/admin/businesses/{bid}", "/admin/audit"):
        assert client.get(path).status_code == 403, path
    assert client.post("/admin/businesses/new", data={"csrf_token": "x", "name": "Evil"}).status_code == 403


def test_password_change_revokes_all_sessions(client):
    make_user("admin@example.com", "admin")
    login(client, "admin@example.com")
    other = new_client()
    login(other, "admin@example.com")
    token = csrf_from(client.get("/account").text)
    bad = client.post("/account/password", data={"csrf_token": token, "current_password": "wrong",
                                                 "new_password": "Another-Strong-Pass-7", "confirm_password": "Another-Strong-Pass-7"})
    assert bad.status_code == 400 and "incorrect" in bad.text
    weak = client.post("/account/password", data={"csrf_token": token, "current_password": PASSWORD,
                                                  "new_password": "short", "confirm_password": "short"})
    assert weak.status_code == 400 and "12 characters" in weak.text
    ok = client.post("/account/password", data={"csrf_token": token, "current_password": PASSWORD,
                                                "new_password": "Another-Strong-Pass-7", "confirm_password": "Another-Strong-Pass-7"},
                     follow_redirects=False)
    assert ok.status_code == 303
    assert other.get("/admin", follow_redirects=False).status_code == 303
    assert login(new_client(), "admin@example.com", "Another-Strong-Pass-7").status_code == 303


def test_profile_name_update(admin):
    token = csrf_from(admin.get("/account").text)
    admin.post("/account/profile", data={"csrf_token": token, "name": "  Ayush   C  "})
    with SessionLocal() as db:
        assert db.scalar(select(User.name).where(User.email == "admin@example.com")) == "Ayush C"


def test_owner_and_admin_login_pages(client):
    assert "Business owner sign in" in client.get("/owner/login").text
    assert "Administrator sign in" in client.get("/admin/login").text
