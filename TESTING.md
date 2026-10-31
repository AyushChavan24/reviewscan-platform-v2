# Testing

## Commands

```powershell
pip install -r requirements-dev.txt
python -m playwright install chromium     # once, for browser tests

pytest                                    # backend + JS unit tests on a temporary SQLite database
pytest tests/e2e                          # browser tests; also refreshes docs/screenshots

# Same backend suite on PostgreSQL (example with Docker):
docker run -d --name rs-pg-test -e POSTGRES_USER=rs -e POSTGRES_PASSWORD=rs-test-pw -e POSTGRES_DB=rs_test -p 55432:5432 postgres:17-alpine
$env:TEST_DATABASE_URL = "postgresql://rs:rs-test-pw@127.0.0.1:55432/rs_test"
pytest
```

The test database schema is always built with `alembic upgrade head`, so every run exercises the migrations. Tests never send real email (SMTP is mocked) and never contact Google (Google URLs are stubbed in the browser).

## What is covered

| File | Covers |
| --- | --- |
| `tests/test_auth.py` | Login/logout, hardened cookies, pre-login CSRF, throttling, disabled users, session expiry, safe `next` redirects, owner vs admin areas, password change revoking sessions |
| `tests/test_businesses.py` | Create/edit, field validation, duplicate and reserved slugs, slug API, permanent slugs, activate/deactivate, search/filter/pagination, delete confirmation, suggestion editing/reset, owner access management, audit records |
| `tests/test_feedback.py` | Submission for ratings 1–5, review page markup (no gating, Copy & Post wording, escaping), validation cases, signed form tokens, honeypot, duplicates, rate limits, no placeholders in any industry pack |
| `tests/test_tenancy.py` | Owner isolation across lists, details, retries, QR downloads and IDs; multi-business owners; admin visibility; revoked owners |
| `tests/test_notifications.py` | Pending without SMTP, correct recipient, HTML escaping, transient retries, permanent auth failures, concurrent sends (single delivery), stale claims, attempt limits, sweeper, submission success when email fails, UI retry, no secrets in logs, error classification, SMTP test command |
| `tests/test_qr.py` | PNG decodes to the public URL (OpenCV), quiet zone, SVG/PDF downloads, 54 × 86 mm card size, readable text on accent colours, auth required |
| `tests/test_security_config.py` | DB URL normalisation, Render URL fallback, production config refusal, URL/slug/password validators, security headers, cross-origin POST blocking, stored XSS, error pages, health checks |
| `tests/test_migrations_cli.py` | Upgrade → upgrade (no-op) → downgrade → upgrade, models/migration drift check, idempotent admin bootstrap, V1 import, prune confirmation, round trip on the configured DB |
| `tests/js/review-core.test.mjs` | Customer-page logic (Google URL check, rating routing, placeholder detection, validation) via `node --test` |
| `tests/e2e/test_flows.py` | Real browser: 4- and 5-star Copy & Post (clipboard contents, Google opens in new tab), 1–3-star private feedback saved with correct rating, validation and server/network errors, back button, keyboard-only flow, touch targets ≥ 44 px, page weight, axe-core (no serious/critical violations on 13 views), admin create flow with slug check and live preview, inline server errors, confirm dialogs, suggestion editor, mobile drawer, owner isolation |
| `tests/e2e/test_screenshots.py` | Every admin, owner and customer screen at 360, 390, 768 and 1440 px with a horizontal-overflow check; screenshots saved to `docs/screenshots` |

## Latest results (local, 2026-11-01)

| Suite | Environment | Result |
| --- | --- | --- |
| Backend + JS unit | Python 3.11, SQLite | **142 passed, 0 failed** |
| Backend + JS unit | Python 3.11, PostgreSQL 17 (Docker) | **142 passed, 0 failed** |
| Browser (Playwright Chromium 156) | Windows 11 | **46 passed, 0 failed** |
| Docker image | `python:3.12-slim`, production mode against PostgreSQL 17 | Built; migrations, bootstrap, `/healthz`, `/readyz`, login, business creation, feedback and QR decode verified; restart showed bootstrap skipped |
| Blocked SMTP simulation | Container with an unroutable SMTP host | Feedback saved in 0.04 s; email recorded as failed (transient) after 3 attempts; no credentials in logs |

Customer review page (390 px, local): 8 requests, about 91 KB transferred, DOMContentLoaded under 150 ms.

## Not verified here

- Real Gmail delivery from V2 (no real SMTP credentials were used in this environment). Run `python -m app.manage test-email --to you@example.com` with your own settings.
- Deployment on Render itself.
- Safari/iOS and Firefox (browser tests run on Chromium only). Test the customer page on a real iPhone and Android phone before launch.
- Printed QR cards: test-scan a physical print.
