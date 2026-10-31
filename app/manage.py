"""Management commands.

    python -m app.manage bootstrap-admin          # create first admin from env, only if none exists
    python -m app.manage create-admin --email ...  # interactive password prompt
    python -m app.manage reset-password --email ...
    python -m app.manage disable-user --email ...
    python -m app.manage test-email --to ...       # send one SMTP test message
    python -m app.manage retry-notifications       # retry eligible pending/failed emails now
    python -m app.manage prune --feedback-days N --yes
    python -m app.manage import-v1 --source-url sqlite:///path/to/review_platform.db [--include-feedback]
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import sys
from datetime import datetime, timedelta
from getpass import getpass

from email_validator import EmailNotValidError, validate_email
from sqlalchemy import create_engine, delete, func, select, text

from . import audit
from .config import get_settings, normalize_database_url
from .db import SessionLocal
from .models import (
    ROLE_ADMIN,
    Business,
    Feedback,
    LoginAttempt,
    LoginSession,
    User,
    utcnow,
)
from .security import hash_password, hex_ok, slug_ok
from .services.suggestions import INDUSTRIES, replace_suggestions, seed_defaults, validate_suggestion

log = logging.getLogger("reviewscan.manage")


def _email(value: str) -> str:
    try:
        return validate_email(value.strip(), check_deliverability=False).normalized.lower()
    except EmailNotValidError as exc:
        raise SystemExit(f"Invalid email address: {exc}") from None


def _prompt_password(email: str) -> str:
    pw = getpass("Password (min 12 characters): ")
    if pw != getpass("Confirm password: "):
        raise SystemExit("Passwords do not match.")
    try:
        return hash_password(pw, email)
    except ValueError as exc:
        raise SystemExit(str(exc)) from None


def bootstrap_admin() -> str:
    """Create the first administrator from BOOTSTRAP_ADMIN_* env vars.

    Safe to run on every deploy: does nothing when any administrator exists,
    and never changes an existing account's password.
    """
    settings = get_settings()
    with SessionLocal() as db:
        if db.scalar(select(func.count(User.id)).where(User.role == ROLE_ADMIN)):
            return "skipped: an administrator already exists"
        if not (settings.bootstrap_admin_email and settings.bootstrap_admin_password):
            return "skipped: no administrator exists and BOOTSTRAP_ADMIN_EMAIL/PASSWORD are not set"
        email = _email(settings.bootstrap_admin_email)
        if db.scalar(select(User.id).where(User.email == email)):
            return "skipped: that email already belongs to a non-admin account"
        try:
            hashed = hash_password(settings.bootstrap_admin_password, email)
        except ValueError as exc:
            return f"skipped: BOOTSTRAP_ADMIN_PASSWORD rejected ({exc})"
        user = User(email=email, name="Administrator", password_hash=hashed, role=ROLE_ADMIN)
        db.add(user)
        db.flush()
        audit.record(db, None, "admin.bootstrapped", "user", user.id, email)
        db.commit()
        return f"created administrator {email}. Remove BOOTSTRAP_ADMIN_PASSWORD from the environment now."


def import_v1(source_url: str, include_feedback: bool) -> None:
    """Copy businesses (and optionally feedback) from a ReviewScan V1 database.

    Users, sessions and passwords are never imported: create fresh accounts.
    """
    src = create_engine(normalize_database_url(source_url))
    with src.connect() as conn, SessionLocal() as db:
        rows = conn.execute(text("SELECT * FROM businesses")).mappings().all()
        mapping = {}
        for r in rows:
            if not slug_ok(r["slug"]):
                print(f"  skipped business with invalid slug: {r['slug']!r}")
                continue
            existing = db.scalar(select(Business).where(Business.slug == r["slug"]))
            if existing:
                print(f"  exists, skipped: {r['slug']}")
                mapping[r["id"]] = existing.id
                continue
            accent = (r.get("accent") or "#4F46E5").upper()
            if not hex_ok(accent):
                accent = "#4F46E5"
            b = Business(slug=r["slug"], name=r["name"], location=r.get("location") or "",
                         website=r.get("website") or "", logo_url=r.get("logo_url") or "",
                         google_review_url=r.get("google_review_url") or "", owner_email=r.get("owner_email") or "",
                         industry=r.get("industry") if r.get("industry") in INDUSTRIES else "general", accent=accent,
                         active=bool(r.get("active", True)))
            db.add(b)
            db.flush()
            imported = []
            try:
                for s in json.loads(r.get("suggestions_json") or "[]"):
                    imported.append(validate_suggestion(s.get("title", ""), s.get("category", "General"), s.get("text", "")))
            except (ValueError, TypeError, AttributeError):
                imported = []
            if imported:
                replace_suggestions(db, b, imported)
            else:
                seed_defaults(db, b)
            mapping[r["id"]] = b.id
            print(f"  imported business: {b.slug} ({len(b.suggestions)} suggestions)")
        count = 0
        if include_feedback:
            for f in conn.execute(text("SELECT * FROM feedback")).mappings():
                if f["business_id"] not in mapping:
                    continue
                status = f.get("email_status") if f.get("email_status") in ("sent", "failed", "pending") else "pending"
                created = f["created_at"]
                if isinstance(created, str):
                    created = datetime.fromisoformat(created.replace("Z", "")).replace(tzinfo=None)
                db.add(Feedback(business_id=mapping[f["business_id"]], rating=f["rating"], message=f["message"],
                                name=f.get("name") or "", email=f.get("email") or "", ip_hash=f.get("ip_hash") or "",
                                email_status=status, created_at=created or utcnow()))
                count += 1
        audit.record(db, None, "import.v1", "", None, f"{len(mapping)} businesses, {count} feedback")
        db.commit()
    print(f"Done: {len(mapping)} businesses, {count} feedback records.")


def main(argv: list[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    parser = argparse.ArgumentParser(prog="python -m app.manage")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("bootstrap-admin")
    for name in ("create-admin", "reset-password", "disable-user"):
        sub.add_parser(name).add_argument("--email", required=True)
    sub.add_parser("test-email").add_argument("--to", required=True)
    sub.add_parser("retry-notifications")
    p = sub.add_parser("prune")
    p.add_argument("--feedback-days", type=int, required=True)
    p.add_argument("--yes", action="store_true")
    i = sub.add_parser("import-v1")
    i.add_argument("--source-url", required=True)
    i.add_argument("--include-feedback", action="store_true")
    sub.add_parser("check-db")
    args = parser.parse_args(argv)

    if args.command == "bootstrap-admin":
        print("Admin bootstrap " + bootstrap_admin())
    elif args.command == "create-admin":
        email = _email(args.email)
        with SessionLocal() as db:
            if db.scalar(select(User.id).where(User.email == email)):
                raise SystemExit("A user with that email already exists.")
            hashed = _prompt_password(email)
            db.add(User(email=email, password_hash=hashed, role=ROLE_ADMIN, name="Administrator"))
            db.commit()
        print(f"Administrator {email} created.")
    elif args.command == "reset-password":
        email = _email(args.email)
        with SessionLocal() as db:
            user = db.scalar(select(User).where(User.email == email))
            if not user:
                raise SystemExit("User not found.")
            user.password_hash = _prompt_password(email)
            db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
            audit.record(db, None, "cli.password_reset", "user", user.id, email)
            db.commit()
        print("Password updated; existing sessions signed out.")
    elif args.command == "disable-user":
        email = _email(args.email)
        with SessionLocal() as db:
            user = db.scalar(select(User).where(User.email == email))
            if not user:
                raise SystemExit("User not found.")
            user.active = False
            db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
            audit.record(db, None, "cli.user_disabled", "user", user.id, email)
            db.commit()
        print("User disabled; sessions revoked.")
    elif args.command == "test-email":
        from .services.notifications import send_smtp_test
        recipient = _email(args.to)
        try:
            asyncio.run(send_smtp_test(recipient))
        except RuntimeError as exc:
            raise SystemExit(str(exc)) from None
        except Exception as exc:  # noqa: BLE001
            raise SystemExit(f"SMTP test failed ({type(exc).__name__}).") from None
        print(f"The SMTP server accepted a test message for {recipient}. Check that inbox (and spam) to confirm delivery.")
    elif args.command == "retry-notifications":
        from .services.notifications import sweep_once
        print(f"Processed {asyncio.run(sweep_once())} notification(s).")
    elif args.command == "prune":
        if args.feedback_days < 1:
            raise SystemExit("--feedback-days must be at least 1.")
        if not args.yes:
            raise SystemExit("Add --yes after confirming your retention policy and backups.")
        now = utcnow()
        with SessionLocal() as db:
            fb = db.execute(delete(Feedback).where(Feedback.created_at < now - timedelta(days=args.feedback_days))).rowcount
            la = db.execute(delete(LoginAttempt).where(LoginAttempt.created_at < now - timedelta(days=30))).rowcount
            ls = db.execute(delete(LoginSession).where(LoginSession.expires_at < now)).rowcount
            audit.record(db, None, "cli.prune", "", None, f"{fb} feedback older than {args.feedback_days} days")
            db.commit()
        print(f"Deleted {fb} feedback records, {la} old login attempts and {ls} expired sessions.")
    elif args.command == "import-v1":
        import_v1(args.source_url, args.include_feedback)
    elif args.command == "check-db":
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
        print("Database connection OK.")


if __name__ == "__main__":
    main(sys.argv[1:])
