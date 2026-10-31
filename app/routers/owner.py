"""Business-scoped pages shared by owners and administrators.

Every route resolves the business through `ensure_business_access`, which
returns 404 for businesses the signed-in owner is not a member of.
"""
from __future__ import annotations

from fastapi import APIRouter, Form, HTTPException, Query, Request
from fastapi.responses import RedirectResponse, Response
from sqlalchemy import case, func, select

from ..auth import AuthDep, DbDep, accessible_business_ids, ensure_business_access, verify_csrf
from ..models import EMAIL_SENT, Business, BusinessMember, Feedback, utcnow
from ..pagination import paginate
from ..services import qr
from ..services.notifications import deliver_notification
from ..web import render
from .admin import feedback_counts

router = APIRouter(prefix="/app")


def _feedback_or_404(db, auth, feedback_id: int) -> tuple[Feedback, Business]:
    fb = db.get(Feedback, feedback_id)
    if not fb:
        raise HTTPException(404, "Feedback not found.")
    business = ensure_business_access(db, auth, fb.business_id)
    return fb, business


@router.get("")
def owner_home(request: Request, auth: AuthDep, db: DbDep):
    if auth.is_admin:
        return RedirectResponse("/admin", status_code=303)
    ids = accessible_business_ids(db, auth.user) or []
    businesses = list(db.scalars(select(Business).where(Business.id.in_(ids or [-1])).order_by(Business.name)))
    counts = feedback_counts(db, ids)
    stats = {}
    if ids:
        total, avg, low = db.execute(
            select(func.count(Feedback.id), func.avg(Feedback.rating),
                   func.sum(case((Feedback.created_at >= utcnow().replace(day=1, hour=0, minute=0, second=0, microsecond=0), 1), else_=0)))
            .where(Feedback.business_id.in_(ids))
        ).one()
        stats = {"total": total or 0, "avg": round(float(avg), 1) if avg else None, "this_month": int(low or 0),
                 "unread": sum(c["unread"] for c in counts.values())}
    recent = list(db.scalars(select(Feedback).where(Feedback.business_id.in_(ids or [-1]))
                             .order_by(Feedback.created_at.desc()).limit(5)))
    return render(request, "owner/home.html", businesses=businesses, counts=counts, stats=stats, recent=recent,
                  nav="overview")


@router.get("/businesses/{business_id}/feedback")
def feedback_list(business_id: int, request: Request, auth: AuthDep, db: DbDep,
                  rating: int = Query(0, ge=0, le=5), view: str = Query(""), page: int = Query(1, ge=1, le=10000)):
    business = ensure_business_access(db, auth, business_id)
    stmt = select(Feedback).where(Feedback.business_id == business.id).order_by(Feedback.created_at.desc())
    if rating:
        stmt = stmt.where(Feedback.rating == rating)
    if view == "unread":
        stmt = stmt.where(Feedback.read_at.is_(None))
    elif view == "failed":
        stmt = stmt.where(Feedback.email_status == "failed")
    result = paginate(db, stmt, page, 15)
    return render(request, "owner/feedback_list.html", business=business, page=result, f_rating=rating,
                  f_view=view, counts=feedback_counts(db, [business.id])[business.id], nav="feedback")


@router.get("/feedback/{feedback_id}")
def feedback_detail(feedback_id: int, request: Request, auth: AuthDep, db: DbDep):
    fb, business = _feedback_or_404(db, auth, feedback_id)
    if fb.read_at is None and not auth.is_admin:
        fb.read_at = utcnow()
        db.commit()
    return render(request, "owner/feedback_detail.html", fb=fb, business=business, nav="feedback")


@router.post("/feedback/{feedback_id}/read")
def mark_read(feedback_id: int, auth: AuthDep, db: DbDep, csrf_token: str = Form("")):
    verify_csrf(auth, csrf_token)
    fb, business = _feedback_or_404(db, auth, feedback_id)
    fb.read_at = fb.read_at or utcnow()
    db.commit()
    return RedirectResponse(f"/app/businesses/{business.id}/feedback?notice=marked", status_code=303)


@router.post("/feedback/{feedback_id}/retry")
async def retry_notification(feedback_id: int, auth: AuthDep, db: DbDep, csrf_token: str = Form("")):
    verify_csrf(auth, csrf_token)
    fb, _business = _feedback_or_404(db, auth, feedback_id)
    if fb.email_status == EMAIL_SENT:
        raise HTTPException(409, "The owner was already notified about this feedback.")
    result = await deliver_notification(fb.id, manual=True)
    notice = "retry_busy" if result is None else "retried"
    return RedirectResponse(f"/app/feedback/{fb.id}?notice={notice}", status_code=303)


# ---------------------------------------------------------------- QR

@router.get("/businesses/{business_id}/qr")
def qr_page(business_id: int, request: Request, auth: AuthDep, db: DbDep):
    business = ensure_business_access(db, auth, business_id)
    return render(request, "owner/qr.html", business=business, url=qr.review_url(business), nav="qr",
                  on_dark_text=qr.on_accent(business.accent) == qr.INK)


def _download(content: bytes, media: str, filename: str, inline: bool = False) -> Response:
    disposition = "inline" if inline else "attachment"
    return Response(content, media_type=media, headers={
        "Content-Disposition": f'{disposition}; filename="{filename}"', "Cache-Control": "private, max-age=300"})


@router.get("/businesses/{business_id}/qr.png")
def qr_png(business_id: int, auth: AuthDep, db: DbDep, download: int = Query(0)):
    b = ensure_business_access(db, auth, business_id)
    return _download(qr.qr_png(qr.review_url(b)), "image/png", f"{b.slug}-qr.png", inline=not download)


@router.get("/businesses/{business_id}/qr.svg")
def qr_svg(business_id: int, auth: AuthDep, db: DbDep, download: int = Query(0)):
    b = ensure_business_access(db, auth, business_id)
    return _download(qr.qr_svg(qr.review_url(b)), "image/svg+xml", f"{b.slug}-qr.svg", inline=not download)


@router.get("/businesses/{business_id}/card.pdf")
def card_pdf(business_id: int, auth: AuthDep, db: DbDep, download: int = Query(1)):
    b = ensure_business_access(db, auth, business_id)
    return _download(qr.card_pdf(b), "application/pdf", f"{b.slug}-review-card.pdf", inline=not download)


@router.get("/businesses/{business_id}/sheet.pdf")
def sheet_pdf(business_id: int, auth: AuthDep, db: DbDep):
    b = ensure_business_access(db, auth, business_id)
    return _download(qr.sheet_pdf(b), "application/pdf", f"{b.slug}-review-cards-a4.pdf")


__all__ = ["router", "BusinessMember"]
