"""Owner email notifications. SMTP is always mocked here — no real email is sent."""
import asyncio
import logging
from datetime import timedelta

import aiosmtplib
import pytest
from fastapi_mail.errors import ConnectionErrors
from sqlalchemy import update

from app.db import SessionLocal
from app.models import Feedback, utcnow
from app.services import notifications as N
from conftest import add_feedback, csrf_from, form_token, login, make_business, make_user, new_client


@pytest.fixture
def smtp(settings, monkeypatch):
    for key, value in {"smtp_host": "smtp.gmail.com", "smtp_port": 587, "smtp_username": "sender@gmail.com",
                       "smtp_password": "app-password-secret", "smtp_from": "sender@gmail.com"}.items():
        monkeypatch.setattr(settings, key, value)
    monkeypatch.setattr(N, "BACKOFF_SECONDS", (0, 0, 0))
    sent = []

    class Mailer:
        failures: list = []

        async def __call__(self, message, _settings):
            await asyncio.sleep(0.01)
            if self.failures:
                raise self.failures.pop(0)
            sent.append(message)

    mailer = Mailer()
    monkeypatch.setattr(N, "send_email", mailer)
    mailer.sent = sent
    return mailer


def fb(fid):
    with SessionLocal() as db:
        return db.get(Feedback, fid)


def test_smtp_config_modes(settings, monkeypatch):
    monkeypatch.setattr(settings, "smtp_from", "sender@gmail.com")
    monkeypatch.setattr(settings, "smtp_port", 587)
    cfg = N.smtp_config(settings)
    assert cfg.MAIL_STARTTLS is True and cfg.MAIL_SSL_TLS is False
    monkeypatch.setattr(settings, "smtp_port", 465)
    cfg = N.smtp_config(settings)
    assert cfg.MAIL_STARTTLS is False and cfg.MAIL_SSL_TLS is True


def test_pending_when_smtp_not_configured():
    bid = make_business("Cafe", "cafe")
    fid = add_feedback(bid)
    assert asyncio.run(N.deliver_notification(fid)) == "pending"
    assert fb(fid).email_attempts == 0


def test_pending_when_business_has_no_owner_email(smtp):
    bid = make_business("Cafe", "cafe", owner_email="")
    fid = add_feedback(bid)
    assert asyncio.run(N.deliver_notification(fid)) == "pending"
    assert "no owner notification email" in fb(fid).email_error
    assert smtp.sent == []


def test_sent_to_correct_owner_with_escaped_html(smtp):
    a = make_business("Alpha <Cafe>", "alpha", owner_email="alpha-owner@example.com")
    make_business("Beta", "beta", owner_email="beta-owner@example.com")
    fid = add_feedback(a, "<script>alert('x')</script> cold food", rating=1, name="Sam", email="sam@example.com")
    assert asyncio.run(N.deliver_notification(fid)) == "sent"
    msg = smtp.sent[0]
    assert [str(r.email) if hasattr(r, "email") else str(r) for r in msg.recipients][0].endswith("alpha-owner@example.com")
    assert "&lt;script&gt;" in msg.body and "<script>" not in msg.body
    assert "Alpha &lt;Cafe&gt;" in msg.body
    assert "<script>alert('x')</script> cold food" in msg.alternative_body
    assert "Rating: 1/5" in msg.alternative_body and "Sam" in msg.alternative_body
    assert msg.subject == "New private feedback (1/5) for Alpha <Cafe>"
    record = fb(fid)
    assert record.email_status == "sent" and record.email_sent_at and record.email_attempts == 1


def test_transient_failures_are_retried_inline(smtp):
    fid = add_feedback(make_business("Cafe", "cafe"))
    smtp.failures = [aiosmtplib.SMTPConnectError("down"), aiosmtplib.SMTPServerDisconnected("bye")]
    assert asyncio.run(N.deliver_notification(fid)) == "sent"
    assert fb(fid).email_attempts == 3


def test_transient_failure_ends_failed_and_retryable(smtp):
    fid = add_feedback(make_business("Cafe", "cafe"))
    smtp.failures = [TimeoutError()] * 3
    assert asyncio.run(N.deliver_notification(fid)) == "failed"
    record = fb(fid)
    assert record.email_status == "failed" and not record.email_error_permanent
    assert "Timed out" in record.email_error
    assert fid in N.retry_candidates(SessionLocal())


def test_permanent_auth_failure_is_not_retried(smtp):
    fid = add_feedback(make_business("Cafe", "cafe"))
    smtp.failures = [ConnectionErrors("wrapped")]
    smtp.failures[0].__context__ = aiosmtplib.SMTPAuthenticationError(535, "5.7.8 bad credentials")
    assert asyncio.run(N.deliver_notification(fid)) == "failed"
    record = fb(fid)
    assert record.email_attempts == 1 and record.email_error_permanent
    assert "sign-in was rejected" in record.email_error
    # Automatic sweeps skip permanent failures...
    assert asyncio.run(N.deliver_notification(fid)) is None
    assert fid not in N.retry_candidates(SessionLocal())
    # ...but a person can retry after fixing the configuration.
    assert asyncio.run(N.deliver_notification(fid, manual=True)) == "sent"


def test_concurrent_deliveries_send_once(smtp):
    fid = add_feedback(make_business("Cafe", "cafe"))

    async def both():
        return await asyncio.gather(N.deliver_notification(fid), N.deliver_notification(fid, manual=True))

    results = asyncio.run(both())
    assert sorted(results, key=str) == sorted(["sent", None], key=str)
    assert len(smtp.sent) == 1


def test_already_sent_is_never_resent(smtp):
    fid = add_feedback(make_business("Cafe", "cafe"))
    asyncio.run(N.deliver_notification(fid))
    assert asyncio.run(N.deliver_notification(fid, manual=True)) is None
    assert len(smtp.sent) == 1


def test_stale_sending_claim_is_recovered(smtp):
    fid = add_feedback(make_business("Cafe", "cafe"), email_status="sending")
    assert asyncio.run(N.deliver_notification(fid)) is None  # fresh claim (claimed_at NULL) not stolen
    with SessionLocal() as db:
        db.execute(update(Feedback).values(email_claimed_at=utcnow() - timedelta(minutes=11)))
        db.commit()
    assert asyncio.run(N.deliver_notification(fid)) == "sent"


def test_attempt_limit_stops_automatic_retries(smtp, settings):
    fid = add_feedback(make_business("Cafe", "cafe"), email_status="failed",
                       email_attempts=settings.notification_max_attempts)
    assert asyncio.run(N.deliver_notification(fid)) is None
    assert asyncio.run(N.sweep_once()) == 0


def test_sweep_processes_pending(smtp):
    bid = make_business("Cafe", "cafe")
    ids = [add_feedback(bid, f"Message {i} about the visit today.") for i in range(3)]
    assert asyncio.run(N.sweep_once()) == 3
    assert all(fb(i).email_status == "sent" for i in ids)


def test_submission_succeeds_when_email_fails(client, smtp):
    make_business("Cafe", "cafe")
    smtp.failures = [OSError("network unreachable")] * 3
    r = client.post("/api/r/cafe/feedback", json={"rating": 1, "message": "Food was cold when it arrived.",
                                                  "token": form_token(client, "cafe")})
    assert r.status_code == 200 and r.json()["ok"]
    with SessionLocal() as db:
        record = db.query(Feedback).one()
        assert record.email_status == "failed" and record.message == "Food was cold when it arrived."


def test_submission_succeeds_when_mailer_raises_unexpectedly(client, smtp):
    make_business("Cafe", "cafe")
    smtp.failures = [RuntimeError("boom")] * 3
    r = client.post("/api/r/cafe/feedback", json={"rating": 2, "message": "Something odd happened here.",
                                                  "token": form_token(client, "cafe")})
    assert r.status_code == 200
    with SessionLocal() as db:
        assert db.query(Feedback).one().email_error.startswith("Unexpected email error")


def test_owner_can_retry_failed_notification_via_ui(smtp):
    bid = make_business("Cafe", "cafe")
    fid = add_feedback(bid, email_status="failed", email_error="Timed out", email_attempts=1)
    make_user("o@example.com", "owner", (bid,))
    c = new_client()
    login(c, "o@example.com")
    page = c.get(f"/app/feedback/{fid}")
    assert "Retry email now" in page.text and "Timed out" in page.text
    r = c.post(f"/app/feedback/{fid}/retry", data={"csrf_token": csrf_from(page.text)}, follow_redirects=False)
    assert r.status_code == 303 and "notice=retried" in r.headers["location"]
    assert fb(fid).email_status == "sent"
    assert c.post(f"/app/feedback/{fid}/retry", data={"csrf_token": csrf_from(page.text)}).status_code == 409


def test_logs_never_contain_secrets_or_feedback(smtp, caplog):
    fid = add_feedback(make_business("Cafe", "cafe"), "Very private complaint text here.")
    err = aiosmtplib.SMTPResponseException(535, "auth failed for sender@gmail.com app-password-secret")
    smtp.failures = [err]
    with caplog.at_level(logging.DEBUG):
        asyncio.run(N.deliver_notification(fid))
    text = caplog.text + fb(fid).email_error
    for secret in ("app-password-secret", "sender@gmail.com", "Very private complaint", "owner@cafe.example"):
        assert secret not in text


@pytest.mark.parametrize("exc,permanent,fragment", [
    (aiosmtplib.SMTPRecipientRefused(550, "no such user", "x@example.com"), True, "refused the owner"),
    (aiosmtplib.SMTPSenderRefused(553, "bad sender", "s@example.com"), True, "SMTP_FROM"),
    (aiosmtplib.SMTPResponseException(421, "try later"), False, "temporarily"),
    (aiosmtplib.SMTPResponseException(554, "rejected"), True, "rejected the message"),
    (aiosmtplib.SMTPConnectTimeoutError("t"), False, "Timed out"),
    (ConnectionRefusedError(), False, "Could not reach"),
    (ValueError("weird"), False, "Unexpected"),
])
def test_error_classification(exc, permanent, fragment):
    result = N.classify_error(exc)
    assert result.permanent is permanent and fragment in result.message


def test_smtp_test_command_stages(settings, monkeypatch):
    for key, value in {"smtp_host": "smtp.gmail.com", "smtp_port": 587, "smtp_username": "sender@gmail.com",
                       "smtp_password": "app-password-secret", "smtp_from": "sender@gmail.com"}.items():
        monkeypatch.setattr(settings, key, value)
    events = []

    class FakeLoop:
        async def getaddrinfo(self, *a, **k):
            events.append("dns")
            return [("ok",)]

    class FakeSMTP:
        is_connected = True

        def __init__(self, **kw):
            assert kw["use_tls"] is False and kw["start_tls"] is False

        async def connect(self): events.append("connect")
        async def starttls(self, **kw): events.append("starttls")

        async def login(self, user, pw):
            assert (user, pw) == ("sender@gmail.com", "app-password-secret")
            events.append("login")

        async def send_message(self, message, **kw):
            assert kw["recipients"] == ["to@example.com"]
            events.append("accepted")

        async def quit(self): events.append("quit")

    monkeypatch.setattr(N.asyncio, "get_running_loop", lambda: FakeLoop())
    monkeypatch.setattr(N.aiosmtplib, "SMTP", FakeSMTP)
    asyncio.run(N.send_smtp_test("to@example.com"))
    assert events == ["dns", "connect", "starttls", "login", "accepted", "quit"]

    class BadLogin(FakeSMTP):
        async def login(self, *a): raise RuntimeError("app-password-secret leaked?")

    monkeypatch.setattr(N.aiosmtplib, "SMTP", BadLogin)
    with pytest.raises(N.SmtpDiagnosticError) as info:
        asyncio.run(N.send_smtp_test("to@example.com"))
    assert str(info.value) == "SMTP authentication failed (RuntimeError)"


def test_smtp_test_refuses_unconfigured():
    with pytest.raises(RuntimeError, match="not fully configured"):
        asyncio.run(N.send_smtp_test("to@example.com"))
