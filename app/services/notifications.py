"""Owner email notifications (FastAPI-Mail over SMTP).

Delivery rules
--------------
* Feedback is committed to the database *before* any email is attempted,
  so SMTP problems can never lose a submission.
* A row is "claimed" with an atomic UPDATE (pending/failed -> sending)
  before sending, so concurrent retries cannot send duplicates.
* Transient failures (network, timeouts, 4xx) are retried a few times
  inline and later by the background sweeper, up to a fixed limit.
* Permanent failures (authentication, 5xx rejections) are never retried
  automatically; an owner/admin can retry manually after fixing config.
* Logs contain only the feedback id and a sanitized error category —
  never recipients, message text or credentials.
"""
from __future__ import annotations

import asyncio
import logging
import socket
from dataclasses import dataclass
from datetime import timedelta, timezone
from email.message import EmailMessage
from pathlib import Path

import aiosmtplib
from fastapi_mail import ConnectionConfig, FastMail, MessageSchema, MessageType
from fastapi_mail.schemas import MultipartSubtypeEnum
from jinja2 import Environment, FileSystemLoader, select_autoescape
from sqlalchemy import and_, or_, select, update

from ..config import Settings, get_settings
from ..db import SessionLocal
from ..models import (
    EMAIL_FAILED,
    EMAIL_PENDING,
    EMAIL_SENDING,
    EMAIL_SENT,
    Business,
    Feedback,
    utcnow,
)

logger = logging.getLogger("reviewscan.notifications")

STALE_CLAIM = timedelta(minutes=10)
BACKOFF_SECONDS = (1.0, 4.0, 10.0)

_templates = Environment(
    loader=FileSystemLoader(Path(__file__).resolve().parent.parent / "templates" / "email"),
    autoescape=select_autoescape(["html"]),
)


# ---------------------------------------------------------------- config

def smtp_config(settings: Settings) -> ConnectionConfig:
    return ConnectionConfig(
        MAIL_USERNAME=settings.smtp_username,
        MAIL_PASSWORD=settings.smtp_password,
        MAIL_FROM=settings.smtp_from,
        MAIL_FROM_NAME=settings.smtp_from_name or None,
        MAIL_PORT=settings.smtp_port,
        MAIL_SERVER=settings.smtp_host,
        MAIL_STARTTLS=settings.smtp_port == 587,
        MAIL_SSL_TLS=settings.smtp_port == 465,
        USE_CREDENTIALS=True,
        VALIDATE_CERTS=True,
        TIMEOUT=settings.smtp_timeout_seconds,
    )


# ---------------------------------------------------------------- errors

@dataclass
class DeliveryError:
    message: str
    permanent: bool


def _chain(exc: BaseException):
    seen = set()
    while exc is not None and id(exc) not in seen:
        seen.add(id(exc))
        yield exc
        exc = exc.__cause__ or exc.__context__


def classify_error(exc: BaseException) -> DeliveryError:
    """Map an exception to a safe, user-facing message and retry policy."""
    for e in _chain(exc):
        if isinstance(e, aiosmtplib.SMTPAuthenticationError):
            return DeliveryError(f"SMTP sign-in was rejected (status {e.code}). Check SMTP_USERNAME and the app password.", True)
        if isinstance(e, (aiosmtplib.SMTPRecipientsRefused, aiosmtplib.SMTPRecipientRefused)):
            return DeliveryError("The mail server refused the owner email address.", True)
        if isinstance(e, aiosmtplib.SMTPSenderRefused):
            return DeliveryError("The mail server refused the SMTP_FROM sender address.", True)
        if isinstance(e, (aiosmtplib.SMTPConnectTimeoutError, aiosmtplib.SMTPTimeoutError, TimeoutError, asyncio.TimeoutError)):
            return DeliveryError("Timed out connecting to the mail server. Outbound SMTP may be blocked on this host.", False)
        if isinstance(e, (aiosmtplib.SMTPConnectError, aiosmtplib.SMTPServerDisconnected, ConnectionError, socket.gaierror)):
            return DeliveryError("Could not reach the mail server. Outbound SMTP may be blocked on this host.", False)
        if isinstance(e, aiosmtplib.SMTPResponseException):
            if 500 <= e.code < 600:
                if e.code in (534, 535):
                    return DeliveryError(f"SMTP sign-in was rejected (status {e.code}). Check SMTP_USERNAME and the app password.", True)
                return DeliveryError(f"The mail server rejected the message (status {e.code}).", True)
            return DeliveryError(f"The mail server is temporarily unavailable (status {e.code}).", False)
        if isinstance(e, OSError):
            return DeliveryError("Network error while contacting the mail server.", False)
    return DeliveryError(f"Unexpected email error ({type(exc).__name__}).", False)


# ---------------------------------------------------------------- message

def _iso(dt) -> str:
    return dt.replace(tzinfo=timezone.utc).strftime("%d %b %Y, %H:%M UTC")


def build_message(business: Business, feedback: Feedback, recipient: str, base_url: str) -> MessageSchema:
    ctx = {
        "business": business,
        "feedback": feedback,
        "submitted": _iso(feedback.created_at),
        "dashboard_url": f"{base_url}/app/feedback/{feedback.id}",
        "stars": "★" * feedback.rating + "☆" * (5 - feedback.rating),
    }
    html = _templates.get_template("feedback.html").render(**ctx)
    text = _templates.get_template("feedback.txt").render(**ctx)
    return MessageSchema(
        subject=f"New private feedback ({feedback.rating}/5) for {business.name}",
        recipients=[recipient],
        reply_to=[feedback.email] if feedback.email else [],
        body=html,
        alternative_body=text,
        subtype=MessageType.html,
        multipart_subtype=MultipartSubtypeEnum.alternative,
    )


async def send_email(message: MessageSchema, settings: Settings) -> None:
    await FastMail(smtp_config(settings)).send_message(message)


# ---------------------------------------------------------------- delivery

def _claim(db, feedback_id: int, manual: bool) -> bool:
    settings = get_settings()
    now = utcnow()
    claimable = or_(
        Feedback.email_status.in_((EMAIL_PENDING, EMAIL_FAILED)),
        and_(Feedback.email_status == EMAIL_SENDING, Feedback.email_claimed_at < now - STALE_CLAIM),
    )
    conditions = [Feedback.id == feedback_id, claimable]
    if not manual:
        conditions += [Feedback.email_error_permanent.is_(False),
                       Feedback.email_attempts < settings.notification_max_attempts]
    result = db.execute(
        update(Feedback).where(*conditions).values(email_status=EMAIL_SENDING, email_claimed_at=now)
        .execution_options(synchronize_session=False)
    )
    db.commit()
    return result.rowcount == 1


async def deliver_notification(feedback_id: int, *, manual: bool = False) -> str | None:
    """Try to email the owner. Returns the final status, or None if not claimed."""
    settings = get_settings()
    with SessionLocal() as db:
        if not _claim(db, feedback_id, manual):
            return None
        fb = db.get(Feedback, feedback_id)
        business = db.get(Business, fb.business_id)

        def finish(status: str, error: str = "", permanent: bool = False):
            fb.email_status, fb.email_error, fb.email_error_permanent = status, error[:200], permanent
            fb.email_claimed_at = None
            if status == EMAIL_SENT:
                fb.email_sent_at = utcnow()
            db.commit()
            return status

        if not settings.smtp_configured:
            return finish(EMAIL_PENDING, "Email is not configured on this server yet.")
        if not business.owner_email:
            return finish(EMAIL_PENDING, "This business has no owner notification email.")

        message = build_message(business, fb, business.owner_email, settings.public_base_url)
        last: DeliveryError | None = None
        for attempt in range(max(1, settings.notification_inline_attempts)):
            if fb.email_attempts >= settings.notification_max_attempts and not manual:
                break
            fb.email_attempts += 1
            fb.email_last_attempt_at = utcnow()
            db.commit()
            try:
                await send_email(message, settings)
                logger.info("Owner notification sent for feedback %s", fb.id)
                return finish(EMAIL_SENT)
            except Exception as exc:  # noqa: BLE001 - classified below
                last = classify_error(exc)
                logger.warning("Owner notification failed for feedback %s (attempt %s): %s",
                               fb.id, fb.email_attempts, last.message)
                if last.permanent:
                    break
                if attempt + 1 < settings.notification_inline_attempts:
                    await asyncio.sleep(BACKOFF_SECONDS[min(attempt, len(BACKOFF_SECONDS) - 1)])
        last = last or DeliveryError("Automatic retry limit reached.", False)
        return finish(EMAIL_FAILED, last.message, last.permanent)


def retry_candidates(db, limit: int = 25) -> list[int]:
    settings = get_settings()
    now = utcnow()
    stmt = (
        select(Feedback.id)
        .where(
            or_(
                and_(Feedback.email_status.in_((EMAIL_PENDING, EMAIL_FAILED)),
                     Feedback.email_error_permanent.is_(False),
                     Feedback.email_attempts < settings.notification_max_attempts),
                and_(Feedback.email_status == EMAIL_SENDING, Feedback.email_claimed_at < now - STALE_CLAIM),
            ),
            Feedback.created_at > now - timedelta(days=7),
        )
        .order_by(Feedback.created_at)
        .limit(limit)
    )
    return list(db.scalars(stmt))


async def sweep_once() -> int:
    if not get_settings().smtp_configured:
        return 0
    with SessionLocal() as db:
        ids = retry_candidates(db)
    for fid in ids:
        await deliver_notification(fid)
    return len(ids)


async def sweeper_loop() -> None:  # pragma: no cover - timing loop
    interval = max(60, get_settings().notification_retry_interval_seconds)
    while True:
        await asyncio.sleep(interval)
        try:
            await sweep_once()
        except Exception as exc:  # noqa: BLE001
            logger.warning("Notification sweep failed: %s", type(exc).__name__)


# ---------------------------------------------------------------- CLI test

class SmtpDiagnosticError(RuntimeError):
    """A stage-specific SMTP error that never includes credentials."""

    def __init__(self, stage: str, cause: Exception):
        self.stage = stage
        code = getattr(cause, "code", None)
        detail = f"{stage} failed ({type(cause).__name__}"
        if isinstance(code, int):
            detail += f", SMTP status {code}"
        super().__init__(detail + ")")


async def send_smtp_test(recipient: str) -> None:
    """Send one test message, reporting each stage separately (kept from V1)."""
    settings = get_settings()
    if not settings.smtp_configured:
        raise RuntimeError("SMTP is not fully configured (SMTP_HOST, SMTP_USERNAME, SMTP_PASSWORD, SMTP_FROM).")
    for label, value in (("SMTP_PASSWORD", settings.smtp_password), ("SMTP_USERNAME", settings.smtp_username),
                         ("SMTP_FROM", settings.smtp_from)):
        if value != value.strip():
            raise RuntimeError(f"{label} has leading or trailing whitespace.")
    try:
        await asyncio.get_running_loop().getaddrinfo(settings.smtp_host, settings.smtp_port, type=socket.SOCK_STREAM)
    except Exception as exc:
        raise SmtpDiagnosticError("DNS resolution", exc) from exc

    smtp = aiosmtplib.SMTP(hostname=settings.smtp_host, port=settings.smtp_port,
                           timeout=settings.smtp_timeout_seconds, use_tls=settings.smtp_port == 465,
                           start_tls=False, validate_certs=True)
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = recipient
    message["Subject"] = "ReviewScan SMTP test"
    message.set_content("This is a ReviewScan SMTP configuration test. No action is needed.")
    try:
        try:
            await smtp.connect()
        except Exception as exc:
            raise SmtpDiagnosticError("TCP connection", exc) from exc
        if settings.smtp_port == 587:
            try:
                await smtp.starttls(server_hostname=settings.smtp_host, validate_certs=True)
            except Exception as exc:
                raise SmtpDiagnosticError("STARTTLS negotiation", exc) from exc
        try:
            await smtp.login(settings.smtp_username, settings.smtp_password)
        except Exception as exc:
            raise SmtpDiagnosticError("SMTP authentication", exc) from exc
        try:
            await smtp.send_message(message, sender=settings.smtp_from, recipients=[recipient])
        except Exception as exc:
            raise SmtpDiagnosticError("Message acceptance", exc) from exc
    finally:
        if smtp.is_connected:
            try:
                await smtp.quit()
            except Exception:  # noqa: BLE001
                pass
