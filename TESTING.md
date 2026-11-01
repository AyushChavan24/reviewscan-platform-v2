# Testing

## Cloudflare Worker

The Worker is tested in the real local Cloudflare runtime: each run starts `wrangler dev` (workerd + local D1) on a free port with a throwaway database, applies the D1 migrations, creates the first admin through `/setup`, and talks to it over HTTP and through Chromium. A small fake SMTP server (`worker/tests/fake_smtp.py`) records email and can simulate sign-in failures and temporary errors. No real email is sent and Google is never contacted.

```powershell
cd worker
npm ci
npm run typecheck                       # TypeScript
npm run test:unit                       # node:test, customer-page logic
..\.venv\Scripts\python -m pytest       # HTTP + QR + browser suites (needs requirements-dev.txt and PyMuPDF)
npm run build                           # production bundle dry run (wrangler deploy --dry-run)
```

| File | Covers |
| --- | --- |
| `tests/test_platform.py` (62) | Health, setup closing after first admin, static assets, sessions and cookie flags, refresh persistence, throttling, CSRF, safe redirects, password change, business create/edit/validation/slugs/activation/search/pagination/delete, suggestions, feedback for ratings 1–5, validation, form tokens, honeypot, duplicates, rate limits, tenant isolation (10 cross-tenant URLs), admin-only routes, read/unread, owner removal, CSP and headers, cross-origin POST, stored XSS, email to the right owner with escaped HTML, permanent vs temporary failures, cron retry, no secrets in logs, language cookie, sidebar preference, admin test email |
| `tests/test_qr_exports.py` (6) | PNG decodes with OpenCV and has a 4-module quiet zone; SVG and card SVG render in Chromium and decode; card PDF is 54×86 mm and decodes after rasterising (PyMuPDF, 300 dpi); A4 sheet has 9 decodable cards; built-in Helvetica widths match ReportLab's AFM data |
| `tests/test_browser.py` (59) | Every admin, owner and customer screen at 320, 360, 390, 430, 768, 1024 and 1440 px with a no-horizontal-overflow check and screenshots in `docs/screenshots/after`; 4–5★ copy & open Google (clipboard + new tab); 1–3★ private feedback saved; validation, server and network errors; Hindi/Marathi switching; back button; keyboard-only; touch targets; page weight and CLS; axe-core on 18 views; admin create flow with slug check and live preview; sidebar collapse persisting; account menu and mobile drawer; confirm dialog; suggestion editor; owner isolation; printed card render |
| `tests/unit/review-core.test.mjs` (6) | Google URL validation, rating routing, placeholder detection, form validation |

PyMuPDF (AGPL) is used only to rasterise PDFs in tests; it is not part of the application.

### Latest results (local runtime, 2026-11-01)

| Suite | Result |
| --- | --- |
| TypeScript typecheck | passed |
| JS unit (`node --test`) | 6 passed, 0 failed |
| Worker HTTP + QR + browser (`pytest` in `worker/`) | **127 passed, 0 failed** |
| Production dry-run build | 246 KiB upload, 74 KiB gzipped |
| Customer page, 390 px | 8 requests, ≈97 KB, DOMContentLoaded ≈115 ms, CLS 0 |

Not verified: deployment to Cloudflare itself, live Gmail delivery from a deployed Worker, Free-plan CPU time on Cloudflare's servers (local runtime does not enforce CPU limits), Safari/Firefox.

## Docker / FastAPI version

## Commands

```powershell
pip install -r requirements-dev.txt
python -m playwright install chromium     # once, for browser tests

pytest                                    # backend + JS unit tests on a temporary SQLite database
pytest tests/e2e                          # browser tests; also refreshes docs/screenshots/before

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
| `tests/e2e/test_screenshots.py` | Every admin, owner and customer screen at 360, 390, 768 and 1440 px with a horizontal-overflow check; screenshots saved to `docs/screenshots/before` |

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
