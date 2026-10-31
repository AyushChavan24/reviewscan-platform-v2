"""Session authentication, CSRF and tenant authorization."""
from __future__ import annotations

import secrets
from dataclasses import dataclass
from datetime import timedelta
from typing import Annotated
from urllib.parse import quote

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .models import Business, BusinessMember, LoginAttempt, LoginSession, User, utcnow
from .security import keyed_hash, new_token, sha256

SESSION_COOKIE = "rs_session"
PRELOGIN_COOKIE = "rs_prelogin"

DbDep = Annotated[Session, Depends(get_db)]


class LoginRequired(Exception):
    def __init__(self, next_path: str = ""):
        self.next_path = next_path


@dataclass
class Auth:
    user: User
    session: LoginSession

    @property
    def csrf(self) -> str:
        return self.session.csrf_token

    @property
    def is_admin(self) -> bool:
        return self.user.is_admin


def client_ip(request: Request) -> str:
    # uvicorn --proxy-headers already resolves X-Forwarded-For from trusted proxies.
    return request.client.host if request.client else "unknown"


def create_session(db: Session, user: User, response: Response) -> LoginSession:
    settings = get_settings()
    token = new_token(40)
    item = LoginSession(
        user_id=user.id,
        token_hash=sha256(token),
        csrf_token=secrets.token_hex(24),
        expires_at=utcnow() + timedelta(hours=settings.session_hours),
    )
    db.add(item)
    user.last_login_at = utcnow()
    # Opportunistic clean-up of this user's expired sessions.
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id, LoginSession.expires_at < utcnow()))
    db.commit()
    response.set_cookie(
        SESSION_COOKIE,
        token,
        httponly=True,
        secure=bool(settings.session_secure),
        samesite="lax",
        max_age=settings.session_hours * 3600,
        path="/",
    )
    response.delete_cookie(PRELOGIN_COOKIE, path="/")
    return item


def end_session(db: Session, auth: Auth, response: Response) -> None:
    db.delete(auth.session)
    db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")


def revoke_user_sessions(db: Session, user_id: int) -> None:
    db.execute(delete(LoginSession).where(LoginSession.user_id == user_id))


def load_auth(request: Request, db: Session) -> Auth | None:
    raw = request.cookies.get(SESSION_COOKIE, "")
    if not raw or len(raw) > 200:
        return None
    item = db.scalar(
        select(LoginSession).where(LoginSession.token_hash == sha256(raw), LoginSession.expires_at > utcnow())
    )
    if not item:
        return None
    user = db.get(User, item.user_id)
    if not user or not user.active:
        return None
    return Auth(user=user, session=item)


def require_auth(request: Request, db: DbDep) -> Auth:
    auth = load_auth(request, db)
    if not auth:
        path = request.url.path
        if request.url.query:
            path += "?" + request.url.query
        raise LoginRequired(path if request.method == "GET" else "")
    request.state.auth = auth
    return auth


def require_admin(auth: Annotated[Auth, Depends(require_auth)]) -> Auth:
    if not auth.is_admin:
        raise HTTPException(403, "This area is for administrators.")
    return auth


AuthDep = Annotated[Auth, Depends(require_auth)]
AdminDep = Annotated[Auth, Depends(require_admin)]


def verify_csrf(auth: Auth, token: str | None) -> None:
    if not token or not secrets.compare_digest(auth.session.csrf_token, str(token)):
        raise HTTPException(403, "Your form expired. Reload the page and try again.")


# ---- tenant isolation ----

def accessible_business_ids(db: Session, user: User) -> list[int] | None:
    """None means 'all businesses' (administrator)."""
    if user.is_admin:
        return None
    return list(db.scalars(select(BusinessMember.business_id).where(BusinessMember.user_id == user.id)))


def ensure_business_access(db: Session, auth: Auth, business_id: int) -> Business:
    """Load a business the current user may see, or 404 (never reveal existence)."""
    business = db.get(Business, business_id)
    if not business:
        raise HTTPException(404, "Business not found.")
    if auth.is_admin:
        return business
    allowed = db.scalar(
        select(BusinessMember.id).where(
            BusinessMember.user_id == auth.user.id, BusinessMember.business_id == business_id
        )
    )
    if not allowed:
        raise HTTPException(404, "Business not found.")
    return business


# ---- login throttling ----

def login_throttled(db: Session, ip: str, email: str) -> bool:
    settings = get_settings()
    cutoff = utcnow() - timedelta(minutes=settings.login_window_minutes)
    ip_h, email_h = keyed_hash("ip:" + ip), keyed_hash("email:" + email)
    by_ip = db.scalar(
        select(func.count(LoginAttempt.id)).where(LoginAttempt.ip_hash == ip_h, LoginAttempt.created_at >= cutoff)
    ) or 0
    by_email = db.scalar(
        select(func.count(LoginAttempt.id)).where(LoginAttempt.email_hash == email_h, LoginAttempt.created_at >= cutoff)
    ) or 0
    return by_ip >= settings.login_rate_limit * 2 or by_email >= settings.login_rate_limit


def record_failed_login(db: Session, ip: str, email: str) -> None:
    db.add(LoginAttempt(ip_hash=keyed_hash("ip:" + ip), email_hash=keyed_hash("email:" + email)))
    db.commit()


def login_redirect_url(next_path: str) -> str:
    return "/login" + (f"?next={quote(next_path, safe='/')}" if next_path else "")
