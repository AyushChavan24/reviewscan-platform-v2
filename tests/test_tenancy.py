"""Tenant isolation: an owner must never reach another business's data."""
import pytest

from conftest import add_feedback, csrf_from, login, make_business, make_user, new_client


@pytest.fixture
def two_tenants():
    a = make_business("Alpha Cafe", "alpha")
    b = make_business("Beta Salon", "beta")
    fa = add_feedback(a, "Alpha secret: the coffee machine was broken.")
    fb = add_feedback(b, "Beta secret: my appointment started late.")
    make_user("alpha@example.com", "owner", (a,))
    c = new_client()
    assert login(c, "alpha@example.com").status_code == 303
    return {"a": a, "b": b, "fa": fa, "fb": fb, "client": c}


def test_owner_sees_only_own_feedback(two_tenants):
    c = two_tenants["client"]
    home = c.get("/app").text
    assert "Alpha secret" in home and "Beta secret" not in home and "Beta Salon" not in home
    own = c.get(f"/app/businesses/{two_tenants['a']}/feedback")
    assert own.status_code == 200 and "Alpha secret" in own.text


@pytest.mark.parametrize("path", [
    "/app/businesses/{b}/feedback", "/app/businesses/{b}/qr", "/app/businesses/{b}/qr.png",
    "/app/businesses/{b}/qr.svg", "/app/businesses/{b}/card.pdf", "/app/businesses/{b}/sheet.pdf",
    "/app/feedback/{fb}", "/app/businesses/99999/feedback", "/app/feedback/99999",
])
def test_owner_gets_404_for_other_business(two_tenants, path):
    url = path.format(**two_tenants)
    r = two_tenants["client"].get(url)
    assert r.status_code == 404
    assert "Beta" not in r.text


def test_owner_cannot_mutate_other_business(two_tenants):
    c = two_tenants["client"]
    token = csrf_from(c.get("/app").text)
    assert c.post(f"/app/feedback/{two_tenants['fb']}/retry", data={"csrf_token": token}).status_code == 404
    assert c.post(f"/app/feedback/{two_tenants['fb']}/read", data={"csrf_token": token}).status_code == 404
    assert c.post(f"/admin/feedback/{two_tenants['fb']}/delete", data={"csrf_token": token}).status_code == 403
    assert c.get(f"/admin/feedback?business={two_tenants['b']}").status_code == 403


def test_owner_with_two_businesses_sees_both(two_tenants):
    make_user("multi@example.com", "owner", (two_tenants["a"], two_tenants["b"]))
    c = new_client()
    login(c, "multi@example.com")
    home = c.get("/app").text
    assert "Alpha Cafe" in home and "Beta Salon" in home


def test_viewing_marks_read_for_owner_only(two_tenants, admin):
    admin.get(f"/app/feedback/{two_tenants['fa']}")
    assert "Unread. " in two_tenants["client"].get(f"/app/businesses/{two_tenants['a']}/feedback").text
    two_tenants["client"].get(f"/app/feedback/{two_tenants['fa']}")
    assert "Unread. " not in two_tenants["client"].get(f"/app/businesses/{two_tenants['a']}/feedback").text


def test_admin_sees_all(two_tenants, admin):
    page = admin.get("/admin/feedback").text
    assert "Alpha secret" in page and "Beta secret" in page
    assert admin.get(f"/app/feedback/{two_tenants['fb']}").status_code == 200
    assert "Beta secret" in admin.get(f"/admin/feedback?business={two_tenants['b']}").text
    assert "Alpha secret" not in admin.get(f"/admin/feedback?business={two_tenants['b']}").text


def test_removed_owner_loses_access(two_tenants, admin):
    token = csrf_from(admin.get(f"/admin/businesses/{two_tenants['a']}").text)
    from app.db import SessionLocal
    from app.models import User
    from sqlalchemy import select
    with SessionLocal() as db:
        uid = db.scalar(select(User.id).where(User.email == "alpha@example.com"))
    r = admin.post(f"/admin/businesses/{two_tenants['a']}/owners/{uid}/remove", data={"csrf_token": token},
                   follow_redirects=False)
    assert r.status_code == 303
    assert two_tenants["client"].get("/app", follow_redirects=False).status_code == 303  # signed out
