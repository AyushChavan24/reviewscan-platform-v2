# Architecture

ReviewScan V2 is a single server-rendered FastAPI application backed by PostgreSQL. There is no separate frontend build: Jinja2 templates, one CSS design system and small vanilla JavaScript files are served by the same process.

```
Phone ──QR──▶ /r/<slug> ─┐                         ┌──▶ PostgreSQL (all businesses, isolated by business_id)
                         ├──▶ FastAPI (uvicorn) ───┤
Admin / owner browser ───┘     │                   └──▶ SMTP (Gmail) via FastAPI-Mail, after the DB commit
                               └── static: CSS, JS, icons, fonts (self-hosted)
```

## Layout

```
app/
  main.py             app setup, security middleware (CSP nonce, headers, Origin check), error pages
  config.py           Pydantic settings from environment; production safety checks; DB URL normalisation
  db.py, models.py    SQLAlchemy 2 engine and models
  auth.py             sessions, CSRF, login throttling, tenant access checks
  security.py         Argon2 hashing, validators, signed form tokens, keyed hashes
  audit.py            audit-log helper
  web.py              template environment, icons, notices, filters
  pagination.py
  routers/
    public.py         /healthz /readyz /r/<slug> /api/r/<slug>/feedback /privacy
    auth.py           /login /admin/login /owner/login /logout /dashboard /account
    admin.py          /admin/... dashboard, businesses, suggestions, owners, feedback, QR index, audit
    owner.py          /app/... business-scoped pages for owners and admins (feedback, QR downloads)
  services/
    businesses.py     form parsing/validation, slug uniqueness, search
    suggestions.py    industry suggestion packs, validation (no placeholders)
    notifications.py  email build, delivery with claim/retry, error classification, SMTP test
    qr.py             PNG/SVG QR, 54×86 mm card PDF, A4 sheet PDF
  templates/          layouts, macros, admin/, owner/, public/, auth/, email/
  static/             css/{base,app,review}.css, js/{app,review,review-core}.js, icons.svg, fonts/
  manage.py           CLI (bootstrap-admin, test-email, retry-notifications, prune, import-v1, ...)
alembic/              migrations (explicit DDL, not create_all)
scripts/start.sh      container entrypoint: migrate → bootstrap admin → uvicorn on $PORT
tests/                pytest (backend), tests/js (node:test), tests/e2e (Playwright)
```

## Data model

| Table | Purpose |
| --- | --- |
| `businesses` | One row per business: slug (permanent), branding, Google link, owner email, active flag |
| `review_suggestions` | Ordered suggestions per business |
| `users` | Admins and owners (`role`), Argon2id password hash |
| `business_members` | Which owner can access which business (many-to-many) |
| `login_sessions` | Server-side sessions: SHA-256 of the cookie token, CSRF token, expiry |
| `login_attempts` | Keyed hashes of IP and email for throttling |
| `feedback` | Private feedback plus email delivery state (`pending/sending/sent/failed`, attempts, sanitized error, permanent flag, claim time) |
| `audit_logs` | Admin changes (no passwords, tokens or feedback text) |

All timestamps are naive UTC.

## Tenant isolation

- Every owner-facing route loads the business through `auth.ensure_business_access`, which checks `business_members` and returns **404** (never 403) for other businesses, so IDs can't be probed.
- Feedback detail and retry resolve the feedback first, then check access to its business.
- `/admin/*` requires the admin role (403 for owners).
- QR downloads are authenticated and scoped the same way.

## Customer flow

`public/review.html` renders all steps; `review.js` switches between them and keeps browser back/forward working with `history.pushState`. Configuration is passed as a non-executable `<script type="application/json">`, so the page runs under a strict CSP without inline scripts. Pure logic (`review-core.mjs`) is unit-tested with Node.

- Rating 4–5 → suggestions (radio group, category chips) → editable textarea → "This describes my own experience" checkbox → copy to clipboard (Clipboard API with `execCommand` fallback) → open Google in a new tab → "Paste it on Google" screen.
- Rating 1–3 → private form; a Google review button is always present (no gating).
- The feedback POST carries an HMAC-signed, time-stamped form token bound to the business slug.

## Notifications

1. `POST /api/r/<slug>/feedback` validates, rate-limits and **commits** the feedback, then schedules delivery as a background task and returns immediately.
2. `deliver_notification` atomically claims the row (`UPDATE ... SET email_status='sending' WHERE status IN ('pending','failed')`). Only one caller can win, so concurrent retries can't send twice. Claims older than 10 minutes are considered abandoned and can be reclaimed.
3. Errors are classified: authentication (535/534) and 5xx rejections are **permanent** (no automatic retry); timeouts, connection errors and 4xx are **transient**.
4. Up to 3 attempts inline with back-off; a background sweeper (every 5 min) retries transient failures up to 6 attempts within 7 days. People can always retry manually.
5. Messages are HTML (Jinja2 autoescaped) with a plain-text alternative and `Reply-To` set to the customer's email when given.

## QR codes

`PUBLIC_BASE_URL/r/<slug>`, error correction level Q, 4-module quiet zone. The card PDF mirrors the review page header (accent band, monogram, name), uses white or dark text based on WCAG luminance, and lists numbered scan steps. Logos aren't fetched server-side for the PDF (avoids SSRF); the card uses the business initial.

## Changes from V1 (ReviewScan-Platform)

| V1 | V2 |
| --- | --- |
| Migration ran `Base.metadata.create_all` | Explicit Alembic DDL, drift check in tests, PostgreSQL advisory lock |
| `postgres://` URLs from Render failed (no psycopg2) | URLs normalised to `postgresql+psycopg://` |
| Fixed port 8000 | Binds `0.0.0.0:$PORT` |
| Email sent inside the request (customer waited for SMTP timeouts) | Sent after commit in the background; response returns immediately |
| No retry policy; `sending` could stick | Transient/permanent classification, limited retries, stale-claim recovery, sweeper |
| One owner per business, owners couldn't download QR | Many-to-many owner access; owners see their QR page |
| Inline config script, no CSP | Strict CSP with per-request nonce for brand colours only |
| No login CSRF, IP-only throttling | Pre-login CSRF cookie, IP + email throttling, constant-time user lookup |
| No production config checks | Start-up refuses weak secret, non-https origin or SQLite |
| Suggestions stored as JSON text | `review_suggestions` table with a structured editor |
| No audit log, no pagination, no search | Audit log, search, filters and pagination |

Not carried over from V1: the Marathi label toggle (suggestions themselves were English-only) and browser voice dictation. Both can be re-added on top of the new review page if needed.
