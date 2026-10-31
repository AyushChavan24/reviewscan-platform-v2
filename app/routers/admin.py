"""Administrator area: every business on the platform."""
from __future__ import annotations

from email_validator import EmailNotValidError, validate_email
from fastapi import APIRouter, Form, HTTPException, Query, Request
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy import case, func, select
from sqlalchemy.orm import selectinload

from .. import audit
from ..auth import AdminDep, DbDep, revoke_user_sessions, verify_csrf
from ..models import (
    EMAIL_FAILED,
    EMAIL_PENDING,
    EMAIL_SENDING,
    ROLE_OWNER,
    AuditLog,
    Business,
    BusinessMember,
    Feedback,
    User,
)
from ..pagination import paginate
from ..security import hash_password, slugify
from ..services.businesses import parse_business_form, search_businesses, slug_taken, unique_slug, RESERVED_SLUGS
from ..services.qr import review_url
from ..services.suggestions import default_suggestions, replace_suggestions, seed_defaults, validate_suggestion
from ..web import render

router = APIRouter(prefix="/admin")


def _business_or_404(db, business_id: int) -> Business:
    business = db.get(Business, business_id)
    if not business:
        raise HTTPException(404, "Business not found.")
    return business


def feedback_counts(db, business_ids: list[int]) -> dict[int, dict]:
    if not business_ids:
        return {}
    rows = db.execute(
        select(Feedback.business_id, func.count(Feedback.id),
               func.sum(case((Feedback.read_at.is_(None), 1), else_=0)),
               func.sum(case((Feedback.email_status == EMAIL_FAILED, 1), else_=0)))
        .where(Feedback.business_id.in_(business_ids)).group_by(Feedback.business_id)
    ).all()
    out = {bid: {"total": 0, "unread": 0, "failed": 0} for bid in business_ids}
    for bid, total, unread, failed in rows:
        out[bid] = {"total": total, "unread": int(unread or 0), "failed": int(failed or 0)}
    return out


# ---------------------------------------------------------------- dashboard

@router.get("")
def dashboard(request: Request, auth: AdminDep, db: DbDep):
    b_total, b_active = db.execute(
        select(func.count(Business.id), func.sum(case((Business.active.is_(True), 1), else_=0)))
    ).one()
    f_total, f_pending, f_failed = db.execute(
        select(func.count(Feedback.id),
               func.sum(case((Feedback.email_status.in_((EMAIL_PENDING, EMAIL_SENDING)), 1), else_=0)),
               func.sum(case((Feedback.email_status == EMAIL_FAILED, 1), else_=0)))
    ).one()
    metrics = {
        "businesses": b_total or 0, "active": int(b_active or 0), "inactive": (b_total or 0) - int(b_active or 0),
        "feedback": f_total or 0, "pending": int(f_pending or 0), "failed": int(f_failed or 0),
    }
    recent_businesses = list(db.scalars(select(Business).order_by(Business.created_at.desc()).limit(5)))
    recent_feedback = list(db.scalars(select(Feedback).options(selectinload(Feedback.business))
                                      .order_by(Feedback.created_at.desc()).limit(6)))
    return render(request, "admin/dashboard.html", metrics=metrics, recent_businesses=recent_businesses,
                  recent_feedback=recent_feedback, nav="dashboard")


# ---------------------------------------------------------------- businesses

@router.get("/businesses")
def business_list(request: Request, auth: AdminDep, db: DbDep, q: str = Query("", max_length=80),
                  status: str = Query("all"), page: int = Query(1, ge=1, le=10000)):
    status = status if status in ("all", "active", "inactive") else "all"
    stmt = search_businesses(db, q.strip(), status).order_by(Business.name)
    result = paginate(db, stmt, page, 15)
    counts = feedback_counts(db, [b.id for b in result.items])
    return render(request, "admin/businesses.html", page=result, counts=counts, q=q.strip(), status=status,
                  nav="businesses")


@router.get("/api/slug")
def slug_check(auth: AdminDep, db: DbDep, name: str = Query("", max_length=120), slug: str = Query("", max_length=80)):
    if slug:
        s = slug.strip().lower()
        from ..security import slug_ok
        valid = slug_ok(s) and s not in RESERVED_SLUGS
        available = valid and not slug_taken(db, s)
        return JSONResponse({"slug": s, "valid": valid, "available": available,
                             "suggestion": unique_slug(db, s) if valid and not available else s})
    return JSONResponse({"slug": unique_slug(db, name or "business"), "valid": True, "available": True})


def _form_page(request, business=None, values=None, errors=None, status=200):
    values = values or {}
    if business and not values:
        values = {k: getattr(business, k) for k in ("name", "slug", "industry", "location", "website",
                                                     "google_review_url", "owner_email", "logo_url", "accent",
                                                     "welcome_message", "active")}
    if not business and not values:
        values = {"accent": "#4F46E5", "industry": "general", "active": True}
    return render(request, "admin/business_form.html", status_code=status, business=business, values=values,
                  errors=errors or {}, nav="businesses")


@router.get("/businesses/new")
def new_business(request: Request, auth: AdminDep):
    return _form_page(request)


@router.post("/businesses/new")
async def create_business(request: Request, auth: AdminDep, db: DbDep):
    form = await request.form()
    verify_csrf(auth, form.get("csrf_token"))
    parsed = parse_business_form(db, form)
    if not parsed.ok:
        return _form_page(request, values=parsed.values, errors=parsed.errors, status=422)
    business = Business(**parsed.values)
    db.add(business)
    db.flush()
    seed_defaults(db, business)
    audit.record(db, auth.user, "business.created", "business", business.id, business.slug)
    db.commit()
    return RedirectResponse(f"/admin/businesses/{business.id}?notice=created", status_code=303)


@router.get("/businesses/{business_id}")
def business_detail(business_id: int, request: Request, auth: AdminDep, db: DbDep):
    business = _business_or_404(db, business_id)
    counts = feedback_counts(db, [business.id])[business.id]
    owners = list(db.scalars(select(User).join(BusinessMember).where(BusinessMember.business_id == business.id)
                             .order_by(User.email)))
    recent = list(db.scalars(select(Feedback).where(Feedback.business_id == business.id)
                             .order_by(Feedback.created_at.desc()).limit(5)))
    return render(request, "admin/business_detail.html", business=business, counts=counts, owners=owners,
                  recent=recent, url=review_url(business), nav="businesses", errors={})


@router.get("/businesses/{business_id}/edit")
def edit_business(business_id: int, request: Request, auth: AdminDep, db: DbDep):
    return _form_page(request, _business_or_404(db, business_id))


@router.post("/businesses/{business_id}/edit")
async def update_business(business_id: int, request: Request, auth: AdminDep, db: DbDep):
    business = _business_or_404(db, business_id)
    form = await request.form()
    verify_csrf(auth, form.get("csrf_token"))
    parsed = parse_business_form(db, form, existing=business)
    if not parsed.ok:
        return _form_page(request, business, parsed.values, parsed.errors, 422)
    changed = [k for k, v in parsed.values.items() if getattr(business, k) != v]
    for key, value in parsed.values.items():
        setattr(business, key, value)
    if changed:
        audit.record(db, auth.user, "business.updated", "business", business.id, ", ".join(changed))
    db.commit()
    return RedirectResponse(f"/admin/businesses/{business.id}?notice=saved", status_code=303)


@router.post("/businesses/{business_id}/status")
def toggle_status(business_id: int, auth: AdminDep, db: DbDep, csrf_token: str = Form(""),
                  active: str = Form(""), next: str = Form("")):
    verify_csrf(auth, csrf_token)
    business = _business_or_404(db, business_id)
    business.active = active == "1"
    audit.record(db, auth.user, "business.activated" if business.active else "business.deactivated",
                 "business", business.id, business.slug)
    db.commit()
    target = next if next.startswith("/admin/") and not next.startswith("//") else f"/admin/businesses/{business.id}"
    sep = "&" if "?" in target else "?"
    return RedirectResponse(f"{target}{sep}notice={'activated' if business.active else 'deactivated'}", status_code=303)


@router.post("/businesses/{business_id}/delete")
def delete_business(business_id: int, auth: AdminDep, db: DbDep, csrf_token: str = Form(""), confirm: str = Form("")):
    verify_csrf(auth, csrf_token)
    business = _business_or_404(db, business_id)
    if confirm.strip() != business.slug:
        raise HTTPException(400, "Type the business slug exactly to confirm deletion.")
    audit.record(db, auth.user, "business.deleted", "business", business.id, business.slug)
    db.delete(business)
    db.commit()
    return RedirectResponse("/admin/businesses?notice=deleted", status_code=303)


# ---------------------------------------------------------------- suggestions

@router.get("/businesses/{business_id}/suggestions")
def suggestions_page(business_id: int, request: Request, auth: AdminDep, db: DbDep):
    business = _business_or_404(db, business_id)
    rows = [{"title": s.title, "category": s.category, "text": s.text} for s in business.suggestions]
    return render(request, "admin/suggestions.html", business=business, rows=rows, error=None, nav="businesses")


@router.post("/businesses/{business_id}/suggestions")
async def save_suggestions(business_id: int, request: Request, auth: AdminDep, db: DbDep):
    business = _business_or_404(db, business_id)
    form = await request.form()
    verify_csrf(auth, form.get("csrf_token"))
    titles, cats, texts = form.getlist("title"), form.getlist("category"), form.getlist("text")
    raw = [{"title": str(t), "category": str(c), "text": str(x)} for t, c, x in zip(titles, cats, texts)
           if str(t).strip() or str(x).strip()]
    try:
        if not 1 <= len(raw) <= 30:
            raise ValueError("Keep between 1 and 30 suggestions.")
        rows = [validate_suggestion(r["title"], r["category"], r["text"]) for r in raw]
    except ValueError as exc:
        return render(request, "admin/suggestions.html", status_code=422, business=business, rows=raw,
                      error=str(exc), nav="businesses")
    replace_suggestions(db, business, rows)
    audit.record(db, auth.user, "suggestions.updated", "business", business.id, f"{len(rows)} suggestions")
    db.commit()
    return RedirectResponse(f"/admin/businesses/{business.id}/suggestions?notice=suggestions", status_code=303)


@router.post("/businesses/{business_id}/suggestions/reset")
def reset_suggestions(business_id: int, auth: AdminDep, db: DbDep, csrf_token: str = Form("")):
    verify_csrf(auth, csrf_token)
    business = _business_or_404(db, business_id)
    replace_suggestions(db, business, default_suggestions(business.industry, business.name))
    audit.record(db, auth.user, "suggestions.reset", "business", business.id, business.industry)
    db.commit()
    return RedirectResponse(f"/admin/businesses/{business.id}/suggestions?notice=suggestions_reset", status_code=303)


# ---------------------------------------------------------------- owner access

@router.post("/businesses/{business_id}/owners")
def add_owner(business_id: int, request: Request, auth: AdminDep, db: DbDep, csrf_token: str = Form(""),
              email: str = Form("", max_length=254), name: str = Form("", max_length=120),
              password: str = Form("", max_length=256)):
    verify_csrf(auth, csrf_token)
    business = _business_or_404(db, business_id)

    def fail(field, msg):
        counts = feedback_counts(db, [business.id])[business.id]
        owners = list(db.scalars(select(User).join(BusinessMember).where(BusinessMember.business_id == business.id)))
        recent = list(db.scalars(select(Feedback).where(Feedback.business_id == business.id)
                                 .order_by(Feedback.created_at.desc()).limit(5)))
        return render(request, "admin/business_detail.html", status_code=422, business=business, counts=counts,
                      owners=owners, recent=recent, url=review_url(business), nav="businesses",
                      errors={field: msg}, owner_form={"email": email, "name": name})

    try:
        email = validate_email(email.strip(), check_deliverability=False).normalized.lower()
    except EmailNotValidError:
        return fail("email", "Enter a valid email address.")
    user = db.scalar(select(User).where(User.email == email))
    if user and user.is_admin:
        return fail("email", "Administrators already see every business.")
    if user:
        if db.scalar(select(BusinessMember.id).where(BusinessMember.user_id == user.id,
                                                     BusinessMember.business_id == business.id)):
            return fail("email", "This owner already has access.")
        user.active = True
    else:
        try:
            hashed = hash_password(password, email)
        except ValueError as exc:
            return fail("password", str(exc))
        user = User(email=email, name=" ".join(name.split())[:120], password_hash=hashed, role=ROLE_OWNER)
        db.add(user)
        db.flush()
    db.add(BusinessMember(user_id=user.id, business_id=business.id))
    audit.record(db, auth.user, "owner.granted", "business", business.id, email)
    db.commit()
    return RedirectResponse(f"/admin/businesses/{business.id}?notice=owner_added#owners", status_code=303)


@router.post("/businesses/{business_id}/owners/{user_id}/remove")
def remove_owner(business_id: int, user_id: int, auth: AdminDep, db: DbDep, csrf_token: str = Form("")):
    verify_csrf(auth, csrf_token)
    membership = db.scalar(select(BusinessMember).where(BusinessMember.business_id == business_id,
                                                        BusinessMember.user_id == user_id))
    if not membership:
        raise HTTPException(404, "Owner access not found.")
    user = db.get(User, user_id)
    db.delete(membership)
    db.flush()
    remaining = db.scalar(select(func.count(BusinessMember.id)).where(BusinessMember.user_id == user_id)) or 0
    if not remaining:
        user.active = False
        revoke_user_sessions(db, user_id)
    audit.record(db, auth.user, "owner.revoked", "business", business_id, user.email)
    db.commit()
    return RedirectResponse(f"/admin/businesses/{business_id}?notice=owner_removed#owners", status_code=303)


@router.post("/businesses/{business_id}/owners/{user_id}/password")
def reset_owner_password(business_id: int, user_id: int, request: Request, auth: AdminDep, db: DbDep,
                         csrf_token: str = Form(""), password: str = Form("", max_length=256)):
    verify_csrf(auth, csrf_token)
    membership = db.scalar(select(BusinessMember).where(BusinessMember.business_id == business_id,
                                                        BusinessMember.user_id == user_id))
    if not membership:
        raise HTTPException(404, "Owner access not found.")
    user = db.get(User, user_id)
    try:
        user.password_hash = hash_password(password, user.email)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    revoke_user_sessions(db, user.id)
    audit.record(db, auth.user, "owner.password_reset", "user", user.id, user.email)
    db.commit()
    return RedirectResponse(f"/admin/businesses/{business_id}?notice=password#owners", status_code=303)


# ---------------------------------------------------------------- feedback & QR & audit

@router.get("/feedback")
def all_feedback(request: Request, auth: AdminDep, db: DbDep, business: int = Query(0, ge=0),
                 rating: int = Query(0, ge=0, le=5), status: str = Query(""), page: int = Query(1, ge=1, le=10000)):
    stmt = select(Feedback).options(selectinload(Feedback.business)).order_by(Feedback.created_at.desc())
    if business:
        stmt = stmt.where(Feedback.business_id == business)
    if rating:
        stmt = stmt.where(Feedback.rating == rating)
    if status in (EMAIL_PENDING, EMAIL_FAILED, "sent", EMAIL_SENDING):
        stmt = stmt.where(Feedback.email_status == status)
    result = paginate(db, stmt, page, 20)
    businesses = list(db.execute(select(Business.id, Business.name).order_by(Business.name)))
    return render(request, "admin/feedback.html", page=result, businesses=businesses, f_business=business,
                  f_rating=rating, f_status=status, nav="feedback")


@router.get("/qr")
def qr_index(request: Request, auth: AdminDep, db: DbDep, q: str = Query("", max_length=80),
             page: int = Query(1, ge=1, le=10000)):
    result = paginate(db, search_businesses(db, q.strip()).order_by(Business.name), page, 12)
    return render(request, "admin/qr_index.html", page=result, q=q.strip(), nav="qr")


@router.get("/audit")
def audit_log(request: Request, auth: AdminDep, db: DbDep, page: int = Query(1, ge=1, le=10000)):
    result = paginate(db, select(AuditLog).order_by(AuditLog.created_at.desc()), page, 30)
    return render(request, "admin/audit.html", page=result, nav="audit")


@router.post("/feedback/{feedback_id}/delete")
def delete_feedback(feedback_id: int, auth: AdminDep, db: DbDep, csrf_token: str = Form("")):
    verify_csrf(auth, csrf_token)
    fb = db.get(Feedback, feedback_id)
    if not fb:
        raise HTTPException(404, "Feedback not found.")
    bid = fb.business_id
    audit.record(db, auth.user, "feedback.deleted", "feedback", fb.id, f"business {bid}")
    db.delete(fb)
    db.commit()
    return RedirectResponse(f"/app/businesses/{bid}/feedback?notice=deleted", status_code=303)


__all__ = ["router", "feedback_counts", "slugify"]
