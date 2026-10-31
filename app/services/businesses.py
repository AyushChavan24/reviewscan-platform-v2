"""Business validation and lookup helpers."""
from __future__ import annotations

from dataclasses import dataclass, field

from email_validator import EmailNotValidError, validate_email
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..models import Business
from ..security import google_review_url_ok, hex_ok, https_url_ok, slug_ok, slugify
from .suggestions import INDUSTRIES

RESERVED_SLUGS = {"admin", "api", "static", "login", "logout", "dashboard", "healthz", "readyz", "app", "new"}

FIELDS = ("name", "slug", "industry", "location", "website", "google_review_url",
          "owner_email", "logo_url", "accent", "welcome_message", "active")


@dataclass
class BusinessForm:
    values: dict
    errors: dict[str, str] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return not self.errors


def slug_taken(db: Session, slug: str, exclude_id: int | None = None) -> bool:
    q = select(Business.id).where(Business.slug == slug)
    if exclude_id:
        q = q.where(Business.id != exclude_id)
    return db.scalar(q) is not None


def unique_slug(db: Session, base: str, exclude_id: int | None = None) -> str:
    base = slugify(base) or "business"
    if base in RESERVED_SLUGS:
        base = f"{base}-reviews"
    candidate, n = base, 2
    while slug_taken(db, candidate, exclude_id):
        suffix = f"-{n}"
        candidate = base[: 80 - len(suffix)] + suffix
        n += 1
    return candidate


def parse_business_form(db: Session, form, existing: Business | None = None) -> BusinessForm:
    v = {k: str(form.get(k, "") or "").strip() for k in FIELDS if k != "active"}
    v["active"] = form.get("active") in ("on", "true", "1")
    v["slug"] = v["slug"].lower()
    v["owner_email"] = v["owner_email"].lower()
    v["accent"] = v["accent"] or "#4F46E5"
    v["industry"] = v["industry"] or "general"
    e: dict[str, str] = {}

    if not 2 <= len(v["name"]) <= 120:
        e["name"] = "Enter the business name (2–120 characters)."
    if existing:
        v["slug"] = existing.slug  # QR codes are printed: the slug is permanent.
    elif not slug_ok(v["slug"]):
        e["slug"] = "Use 2–80 lowercase letters, numbers and single hyphens."
    elif v["slug"] in RESERVED_SLUGS:
        e["slug"] = "This word is reserved. Choose a different slug."
    elif slug_taken(db, v["slug"]):
        e["slug"] = f"This slug is already used. Try “{unique_slug(db, v['slug'])}”."
    if v["google_review_url"] and not google_review_url_ok(v["google_review_url"]):
        e["google_review_url"] = "Paste the official https:// link from Google Business Profile (g.page, google.com or maps.app.goo.gl)."
    if not https_url_ok(v["website"]):
        e["website"] = "Enter a full https:// address, or leave it empty."
    if not https_url_ok(v["logo_url"]):
        e["logo_url"] = "Enter an https:// image address, or leave it empty."
    if v["owner_email"]:
        try:
            v["owner_email"] = validate_email(v["owner_email"], check_deliverability=False).normalized.lower()
        except EmailNotValidError:
            e["owner_email"] = "Enter a valid email address for notifications."
    if not hex_ok(v["accent"]):
        e["accent"] = "Use a six-digit hex colour such as #4F46E5."
    else:
        v["accent"] = v["accent"].upper()
    if v["industry"] not in INDUSTRIES:
        e["industry"] = "Choose an industry from the list."
    v["location"] = v["location"][:120]
    if len(v["welcome_message"]) > 200:
        e["welcome_message"] = "Keep the welcome message under 200 characters."
    return BusinessForm(values=v, errors=e)


def search_businesses(db: Session, q: str = "", status: str = "all", ids: list[int] | None = None):
    stmt = select(Business)
    if ids is not None:
        stmt = stmt.where(Business.id.in_(ids or [-1]))
    if q:
        term = q.lower()[:80].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        like = f"%{term}%"
        stmt = stmt.where(or_(func.lower(Business.name).like(like, escape="\\"),
                              Business.slug.like(like, escape="\\"),
                              func.lower(Business.owner_email).like(like, escape="\\")))
    if status == "active":
        stmt = stmt.where(Business.active.is_(True))
    elif status == "inactive":
        stmt = stmt.where(Business.active.is_(False))
    return stmt
