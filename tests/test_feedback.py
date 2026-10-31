import time

import pytest
from sqlalchemy import func, select

from app.db import SessionLocal
from app.models import Feedback
from app.security import sign_form_token
from app.services.suggestions import INDUSTRIES, PLACEHOLDER_RE, default_suggestions
from conftest import form_token, make_business

MSG = "The table was not ready when we arrived."


def submit(client, slug="cafe", **body):
    payload = {"rating": 2, "message": MSG, "name": "", "email": "", "website": "",
               "token": body.pop("token", None) or form_token(client, slug), **body}
    return client.post(f"/api/r/{slug}/feedback", json=payload)


@pytest.mark.parametrize("rating", [1, 2, 3, 4, 5])
def test_feedback_saved_for_every_rating(client, rating):
    bid = make_business("Cafe", "cafe")
    r = submit(client, rating=rating, message=f"Rating {rating}: the service could improve.", name=" Sam  Lee ",
               email="Sam@Example.com")
    assert r.status_code == 200 and r.json()["ok"] is True
    with SessionLocal() as db:
        fb = db.scalar(select(Feedback).where(Feedback.business_id == bid))
        assert fb.rating == rating and fb.name == "Sam Lee" and fb.email == "Sam@example.com"
        assert fb.email_status == "pending"  # SMTP not configured in tests
        assert fb.email_error == "Email is not configured on this server yet."
        assert len(fb.ip_hash) == 64


def test_review_page_flow_markup(client):
    make_business("Cafe <Blue>", "cafe")
    page = client.get("/r/cafe").text
    # rating step with five labelled stars
    for n, word in [(1, "Poor"), (3, "Okay"), (5, "Excellent")]:
        assert f'data-rating="{n}"' in page and word in page
    # Copy & Post handoff with honest instructions
    assert "Copy &amp; post on Google" in page and "Google doesn't let other sites post for you" in page
    # No review gating: the feedback step also offers Google.
    feedback_step = page.split('data-step="feedback"')[1].split('data-step="copied"')[0]
    assert "Write a Google review" in feedback_step and "https://g.page/r/TEST/review" in feedback_step
    # Business name is escaped in HTML and in the JSON config.
    assert "Cafe &lt;Blue&gt;" in page and "<Blue>" not in page.replace("Cafe \\u003cBlue\\u003e", "")


def test_review_page_without_google_link_still_offers_feedback(client):
    make_business("Cafe", "cafe", google_review_url="")
    page = client.get("/r/cafe").text
    assert "hasn't connected its Google review page yet" in page
    assert 'id="feedback-form"' in page


@pytest.mark.parametrize("body,status,text", [
    ({"message": "too short"}, 422, "at least 10 characters"),
    ({"message": "   \n\n   short  \t"}, 422, "at least 10 characters"),
    ({"email": "not-an-email"}, 422, "valid email"),
    ({"message": "See http://a.example http://b.example http://c.example now"}, 422, "links"),
    ({"rating": 0}, 422, ""),
    ({"rating": 6}, 422, ""),
    ({"message": "x" * 3001}, 422, ""),
    ({"name": "n" * 81}, 422, ""),
    ({"token": "1.forged"}, 400, "expired"),
])
def test_feedback_validation(client, body, status, text):
    make_business("Cafe", "cafe")
    r = submit(client, **body)
    assert r.status_code == status
    assert text in r.json()["error"]
    with SessionLocal() as db:
        assert db.scalar(select(func.count(Feedback.id))) == 0


def test_token_from_another_business_is_rejected(client):
    make_business("Cafe", "cafe")
    make_business("Salon", "salon")
    assert submit(client, "cafe", token=form_token(client, "salon")).status_code == 400


def test_old_and_too_fast_tokens(client, settings, monkeypatch):
    make_business("Cafe", "cafe")
    old = sign_form_token("feedback:cafe", time.time() - 90000)
    assert submit(client, token=old).status_code == 400
    monkeypatch.setattr(settings, "feedback_min_seconds", 5)
    fresh = sign_form_token("feedback:cafe")
    r = submit(client, token=fresh)
    assert r.status_code == 429 and "very fast" in r.json()["error"]


def test_honeypot_pretends_success_but_stores_nothing(client):
    make_business("Cafe", "cafe")
    assert submit(client, website="https://spam.example").json() == {"ok": True}
    with SessionLocal() as db:
        assert db.scalar(select(func.count(Feedback.id))) == 0


def test_duplicate_submission_is_ignored(client):
    make_business("Cafe", "cafe")
    assert submit(client).status_code == 200
    second = submit(client)
    assert second.status_code == 200 and "already received" in second.json()["message"]
    with SessionLocal() as db:
        assert db.scalar(select(func.count(Feedback.id))) == 1


def test_rate_limit_per_device_and_business(client):
    make_business("Cafe", "cafe")
    make_business("Salon", "salon")
    for i in range(5):
        assert submit(client, message=f"Message number {i} about the visit.").status_code == 200
    blocked = submit(client, message="One more message about the visit.")
    assert blocked.status_code == 429 and "try again later" in blocked.json()["error"]
    # A different business is counted separately.
    assert submit(client, "salon").status_code == 200


def test_unknown_business_404(client):
    assert client.get("/r/missing").status_code == 404
    assert client.post("/api/r/missing/feedback", json={"rating": 1, "message": MSG, "token": "x"}).status_code == 404


def test_feedback_never_exposed_publicly(client):
    make_business("Cafe", "cafe")
    submit(client, message="Private complaint about the bathroom.")
    assert "Private complaint" not in client.get("/r/cafe").text
    with SessionLocal() as db:
        fid = db.scalar(select(Feedback.id))
    assert client.get(f"/app/feedback/{fid}", follow_redirects=False).status_code == 303


@pytest.mark.parametrize("industry", list(INDUSTRIES))
def test_default_suggestions_have_no_placeholders(industry):
    rows = default_suggestions(industry, "Acme Studio")
    assert len(rows) >= 7
    for row in rows:
        assert not PLACEHOLDER_RE.search(row["text"]), row
        assert 15 <= len(row["text"]) <= 500
