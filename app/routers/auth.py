"""Sign-in, sign-out and account settings."""
from __future__ import annotations

import secrets

from fastapi import APIRouter, Form, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import select

from .. import audit
from ..auth import (
    PRELOGIN_COOKIE,
    AuthDep,
    DbDep,
    client_ip,
    create_session,
    end_session,
    load_auth,
    login_throttled,
    record_failed_login,
    revoke_user_sessions,
    verify_csrf,
)
from ..config import get_settings
from ..models import User
from ..security import hash_password, safe_next_path, verify_password
from ..web import render

router = APIRouter()

AUDIENCES = {
    "admin": ("Administrator sign in", "Manage every business, QR code and notification from one place."),
    "owner": ("Business owner sign in", "See the private feedback your customers send you."),
    "": ("Sign in to ReviewScan", "Administrators and business owners use the same sign-in."),
}


def _login_page(request: Request, audience: str = "", error: str | None = None, email: str = "", status: int = 200):
    token = request.cookies.get(PRELOGIN_COOKIE) or secrets.token_urlsafe(24)
    title, subtitle = AUDIENCES.get(audience, AUDIENCES[""])
    response = render(request, "auth/login.html", status_code=status, error=error, email=email,
                      prelogin=token, title=title, subtitle=subtitle, audience=audience,
                      next=safe_next_path(request.query_params.get("next"), ""))
    response.set_cookie(PRELOGIN_COOKIE, token, httponly=True, secure=bool(get_settings().session_secure),
                        samesite="strict", max_age=3600, path="/")
    return response


@router.get("/login")
def login_page(request: Request, db: DbDep):
    if load_auth(request, db):
        return RedirectResponse("/dashboard", status_code=303)
    return _login_page(request)


@router.get("/admin/login")
def admin_login_page(request: Request, db: DbDep):
    if load_auth(request, db):
        return RedirectResponse("/dashboard", status_code=303)
    return _login_page(request, "admin")


@router.get("/owner/login")
def owner_login_page(request: Request, db: DbDep):
    if load_auth(request, db):
        return RedirectResponse("/dashboard", status_code=303)
    return _login_page(request, "owner")


@router.post("/login")
def login(request: Request, db: DbDep, email: str = Form("", max_length=254), password: str = Form("", max_length=256),
          prelogin: str = Form(""), next: str = Form(""), audience: str = Form("")):
    cookie = request.cookies.get(PRELOGIN_COOKIE, "")
    if not cookie or not prelogin or not secrets.compare_digest(cookie, prelogin):
        return _login_page(request, audience, "Your sign-in form expired. Try again.", email, 400)
    email = email.strip().lower()
    ip = client_ip(request)
    if login_throttled(db, ip, email):
        return _login_page(request, audience, "Too many sign-in attempts. Wait 15 minutes and try again.", email, 429)
    user = db.scalar(select(User).where(User.email == email)) if email else None
    if not user or not user.active or not verify_password(user.password_hash if user else None, password):
        record_failed_login(db, ip, email)
        return _login_page(request, audience, "That email and password don't match an active account.", email, 401)
    response = RedirectResponse(safe_next_path(next, "/dashboard"), status_code=303)
    create_session(db, user, response)
    return response


@router.post("/logout")
def logout(auth: AuthDep, db: DbDep, csrf_token: str = Form("")):
    verify_csrf(auth, csrf_token)
    response = RedirectResponse("/login", status_code=303)
    end_session(db, auth, response)
    return response


@router.get("/dashboard")
def dashboard(auth: AuthDep):
    return RedirectResponse("/admin" if auth.is_admin else "/app", status_code=303)


@router.get("/account")
def account(request: Request, auth: AuthDep):
    return render(request, "account.html", errors={}, nav="account")


@router.post("/account/profile")
def update_profile(request: Request, auth: AuthDep, db: DbDep, csrf_token: str = Form(""), name: str = Form("", max_length=120)):
    verify_csrf(auth, csrf_token)
    auth.user.name = " ".join(name.split())[:120]
    db.commit()
    return RedirectResponse("/account?notice=saved", status_code=303)


@router.post("/account/password")
def change_password(request: Request, auth: AuthDep, db: DbDep, csrf_token: str = Form(""),
                    current_password: str = Form("", max_length=256), new_password: str = Form("", max_length=256),
                    confirm_password: str = Form("", max_length=256)):
    verify_csrf(auth, csrf_token)
    errors = {}
    if not verify_password(auth.user.password_hash, current_password):
        errors["current_password"] = "Your current password is incorrect."
    elif new_password != confirm_password:
        errors["confirm_password"] = "The new passwords don't match."
    else:
        try:
            auth.user.password_hash = hash_password(new_password, auth.user.email)
        except ValueError as exc:
            errors["new_password"] = str(exc)
    if errors:
        return render(request, "account.html", status_code=400, errors=errors, nav="account")
    revoke_user_sessions(db, auth.user.id)
    audit.record(db, auth.user, "account.password_changed", "user", auth.user.id)
    db.commit()
    response = RedirectResponse("/login", status_code=303)
    response.delete_cookie("rs_session", path="/")
    return response

