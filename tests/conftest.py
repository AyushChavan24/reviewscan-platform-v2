"""Shared test fixtures.

The database schema is created through Alembic migrations (not create_all),
so every test run also exercises the migration path. Set TEST_DATABASE_URL
to run the whole suite against PostgreSQL.
"""
from __future__ import annotations

import os
import re
import tempfile
from pathlib import Path

_tmp = Path(tempfile.mkdtemp(prefix="reviewscan-tests-"))
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{(_tmp / 'test.db').as_posix()}"
os.environ.update({
    "ENVIRONMENT": "test",
    "PUBLIC_BASE_URL": "https://reviews.example.test",
    "SECRET_KEY": "test-secret-key-that-is-long-enough-1234567890",
    "SESSION_SECURE": "false",
    "FEEDBACK_MIN_SECONDS": "0",
    "FEEDBACK_RATE_LIMIT": "5",
    "LOGIN_RATE_LIMIT": "5",
    "NOTIFICATION_SWEEPER_ENABLED": "false",
    "SMTP_HOST": "", "SMTP_USERNAME": "", "SMTP_PASSWORD": "", "SMTP_FROM": "",
    "BOOTSTRAP_ADMIN_EMAIL": "", "BOOTSTRAP_ADMIN_PASSWORD": "",
})

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def alembic_config(url: str | None = None) -> Config:
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "alembic"))
    if url:
        cfg.attributes["database_url"] = url
    return cfg


command.upgrade(alembic_config(), "head")

from app.config import get_settings  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Business, BusinessMember, Feedback, User  # noqa: E402
from app.security import hash_password  # noqa: E402
from app.services.suggestions import seed_defaults  # noqa: E402

PASSWORD = "Correct-Horse-Battery-9"


@pytest.fixture(autouse=True)
def clean_db():
    yield
    with engine.begin() as conn:
        for table in reversed(Base.metadata.sorted_tables):
            conn.execute(text(f"DELETE FROM {table.name}"))


@pytest.fixture
def settings():
    return get_settings()


def csrf_from(html: str) -> str:
    found = re.search(r'name="csrf_token" value="([^"]+)"', html)
    assert found, "CSRF token missing from page"
    return found.group(1)


def make_user(email: str, role: str = "owner", business_ids: tuple[int, ...] = (), password: str = PASSWORD,
              active: bool = True) -> int:
    with SessionLocal() as db:
        user = User(email=email, password_hash=hash_password(password), role=role, active=active)
        db.add(user)
        db.flush()
        for bid in business_ids:
            db.add(BusinessMember(user_id=user.id, business_id=bid))
        db.commit()
        return user.id


def login(client: TestClient, email: str, password: str = PASSWORD, next_path: str = ""):
    page = client.get("/login")
    pre = re.search(r'name="prelogin" value="([^"]+)"', page.text).group(1)
    return client.post("/login", data={"email": email, "password": password, "prelogin": pre, "next": next_path},
                       follow_redirects=False)


def make_business(name: str, slug: str, **kw) -> int:
    with SessionLocal() as db:
        b = Business(name=name, slug=slug, google_review_url=kw.pop("google_review_url", "https://g.page/r/TEST/review"),
                     owner_email=kw.pop("owner_email", f"owner@{slug}.example"), **kw)
        db.add(b)
        db.flush()
        seed_defaults(db, b)
        db.commit()
        return b.id


def add_feedback(business_id: int, message: str = "The service was slower than expected today.", rating: int = 2,
                 **kw) -> int:
    with SessionLocal() as db:
        f = Feedback(business_id=business_id, rating=rating, message=message, ip_hash="test", **kw)
        db.add(f)
        db.commit()
        return f.id


@pytest.fixture
def client():
    with TestClient(app, base_url="https://reviews.example.test") as c:
        yield c


@pytest.fixture
def admin(client):
    make_user("admin@example.com", "admin")
    assert login(client, "admin@example.com").status_code == 303
    return client


def new_client() -> TestClient:
    return TestClient(app, base_url="https://reviews.example.test")


def form_token(client: TestClient, slug: str) -> str:
    page = client.get(f"/r/{slug}")
    return re.search(r'"formToken":\s*"([^"]+)"', page.text).group(1)
