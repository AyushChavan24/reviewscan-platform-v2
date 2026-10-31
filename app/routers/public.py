"""Public routes: health checks, the customer review page and feedback API."""
from __future__ import annotations

import re
from datetime import timedelta

from email_validator import EmailNotValidError, validate_email
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from fastapi.responses import JSONResponse, PlainTextResponse, RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select, text

from ..auth import DbDep, client_ip, load_auth
from ..config import get_settings
from ..models import Business, Feedback, utcnow
from ..security import form_token_age, keyed_hash, sign_form_token
from ..services.notifications import deliver_notification
from ..services.suggestions import public_suggestions
from ..web import render

router = APIRouter()

URL_RE = re.compile(r"https?://|www\.", re.I)
CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
BUSINESS_BURST_PER_MINUTE = 30


@router.get("/healthz", include_in_schema=False)
def healthz():
    """Liveness: fast, no database access (used by Render's health check)."""
    return {"status": "ok"}


@router.get("/readyz", include_in_schema=False)
def readyz(db: DbDep):
    try:
        db.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001
        return JSONResponse({"status": "unavailable"}, status_code=503)
    return {"status": "ok"}


@router.get("/robots.txt", include_in_schema=False)
def robots():
    return PlainTextResponse("User-agent: *\nDisallow: /\n")


@router.get("/", include_in_schema=False)
def home(request: Request, db: DbDep):
    return RedirectResponse("/dashboard" if load_auth(request, db) else "/login", status_code=302)


@router.get("/privacy")
def privacy(request: Request):
    return render(request, "public/privacy.html")


@router.get("/r/{slug}")
def review_page(slug: str, request: Request, db: DbDep):
    business = db.scalar(select(Business).where(Business.slug == slug.lower()[:80]))
    if not business:
        raise HTTPException(404, "This review page does not exist. Check the link or scan the code again.")
    if not business.active:
        return render(request, "public/unavailable.html", status_code=404, business=business)
    config = {
        "slug": business.slug,
        "businessName": business.name,
        "googleReviewUrl": business.google_review_url,
        "suggestions": public_suggestions(business),
        "feedbackEndpoint": f"/api/r/{business.slug}/feedback",
        "formToken": sign_form_token(f"feedback:{business.slug}"),
    }
    return render(request, "public/review.html", business=business, config=config)


class FeedbackIn(BaseModel):
    rating: int = Field(ge=1, le=5)
    message: str = Field(min_length=1, max_length=3000)
    name: str = Field(default="", max_length=80)
    email: str = Field(default="", max_length=254)
    website: str = Field(default="", max_length=300)  # honeypot
    token: str = Field(default="", max_length=100)


def _clean(value: str) -> str:
    return CONTROL_RE.sub("", value.replace("\r\n", "\n")).strip()


@router.post("/api/r/{slug}/feedback")
async def submit_feedback(slug: str, payload: FeedbackIn, request: Request, db: DbDep, tasks: BackgroundTasks):
    settings = get_settings()
    business = db.scalar(select(Business).where(Business.slug == slug, Business.active.is_(True)))
    if not business:
        raise HTTPException(404, "This business is not accepting feedback right now.")

    # Bots fill the hidden field: pretend success, store nothing.
    if payload.website:
        return {"ok": True}

    age = form_token_age(f"feedback:{business.slug}", payload.token)
    if age is None or age > 86400:
        raise HTTPException(400, "This page has expired. Reload it and send your feedback again.")
    if age < settings.feedback_min_seconds:
        raise HTTPException(429, "That was very fast. Wait a moment and send again.")

    message, name = _clean(payload.message), " ".join(_clean(payload.name).split())
    if len(message) < 10:
        raise HTTPException(422, "Write at least 10 characters so the team understands what happened.")
    if len(URL_RE.findall(message)) > 2:
        raise HTTPException(422, "Remove the links from your message and try again.")
    email = ""
    if payload.email.strip():
        try:
            email = validate_email(payload.email.strip(), check_deliverability=False).normalized
        except EmailNotValidError:
            raise HTTPException(422, "Enter a valid email address, or leave the email field empty.") from None

    ip_hash = keyed_hash("ip:" + client_ip(request))
    now = utcnow()
    recent = db.scalar(select(func.count(Feedback.id)).where(
        Feedback.business_id == business.id, Feedback.ip_hash == ip_hash,
        Feedback.created_at >= now - timedelta(minutes=settings.feedback_window_minutes))) or 0
    if recent >= settings.feedback_rate_limit:
        raise HTTPException(429, "You've sent several messages already. Please try again later.")
    burst = db.scalar(select(func.count(Feedback.id)).where(
        Feedback.business_id == business.id, Feedback.created_at >= now - timedelta(minutes=1))) or 0
    if burst >= BUSINESS_BURST_PER_MINUTE:
        raise HTTPException(429, "Too many messages right now. Please try again in a minute.")

    # Double-submit protection: same message from the same device within 10 minutes.
    duplicate = db.scalar(select(Feedback.id).where(
        Feedback.business_id == business.id, Feedback.ip_hash == ip_hash, Feedback.message == message,
        Feedback.created_at >= now - timedelta(minutes=10)))
    if duplicate:
        return {"ok": True, "message": "Your feedback was already received."}

    item = Feedback(business_id=business.id, rating=payload.rating, message=message, name=name[:80],
                    email=email, ip_hash=ip_hash)
    db.add(item)
    db.commit()
    # The submission is now durable. Email runs after the response is sent.
    tasks.add_task(deliver_notification, item.id)
    return {"ok": True, "message": "Thank you. Your feedback was sent privately to the team."}
