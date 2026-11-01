# ReviewScan on Cloudflare — architecture and decision record

Branch: `feat/reviewscan-cloudflare-redesign`. Date: 2026-11-01.

## 1. What existed (audit of V2 on `main`)

| Area | V2 implementation | Reused on Cloudflare? |
| --- | --- | --- |
| Web framework | FastAPI 0.128 + Jinja2, uvicorn in Docker | Logic ported; runtime replaced (see §3) |
| Data | SQLAlchemy 2 + Alembic, PostgreSQL 17 (SQLite locally) | Schema ported to D1 SQL migrations |
| Auth | Argon2id hashes, DB sessions (SHA-256 token hash), per-session CSRF, pre-login CSRF cookie, IP + email throttling | Same design; PBKDF2-SHA256 via Web Crypto instead of Argon2 |
| Tenancy | `business_members`, `ensure_business_access` → 404 | Same rule, same 404 behaviour |
| Customer flow | Rate → suggestions/editor → Copy & Post, or private form; Google always offered | Same flow, redesigned, plus EN/HI/MR interface and optional topics/phone |
| Email | FastAPI-Mail over SMTP, claim-before-send, transient vs permanent, sweeper | Same rules; new SMTP client on Cloudflare TCP sockets; optional HTTPS API |
| QR / print | qrcode + Pillow (PNG/SVG), ReportLab card PDF and A4 sheet | Re-implemented without native libraries (pure TypeScript PNG/SVG/PDF) |
| Tests | 142 pytest (SQLite + PostgreSQL), 46 Playwright | Kept for V2; new 120+ Worker tests against local workerd + D1 |
| Deploy | Dockerfile, Render blueprint, Compose + Caddy | Kept unchanged for the Docker/VPS path; new `worker/` for Cloudflare |

Baseline re-run on this branch before changes: **142 passed** (backend + JS) and **46 passed** (browser), 2026-11-01.

## 2. Can the FastAPI app run on Python Workers? (measured)

Cloudflare documents FastAPI on Python Workers via `workers.asgi`. To check our real dependencies, a probe Python Worker was built with V2's requirement list and run with `pywrangler dev` (workers-py 1.17.9, Pyodide for CPython 3.14) on this machine:

| Probe | Result |
| --- | --- |
| Package resolution for Pyodide | All resolved (Pyodide wheels for argon2-cffi-bindings, Pillow, cffi, cryptography) |
| `import` of sqlalchemy, argon2, PIL, qrcode, reportlab, psycopg, jinja2, email_validator, fastapi_mail, aiosmtplib | All import |
| Vendored bundle size | **54.4 MiB** (Free limit 64 MiB uncompressed) |
| First request (imports) | **17–34 s** locally |
| Empty FastAPI route, warm | **≈8 ms** wall time (Free CPU budget is 10 ms per request) |
| One Argon2id hash (V2 parameters) | **42–48 ms** (well over 10 ms) |
| QR PNG / ReportLab PDF, warm | 17 ms / 8 ms (first use 300 ms / 230 ms) |
| SQLAlchemy | Works only against an in-memory SQLite file inside the isolate — not durable. No D1 dialect; D1 is an async JS binding. |
| psycopg | Imports, but cannot reach PostgreSQL (no libpq; we are moving to D1 anyway) |
| aiosmtplib connect to smtp.gmail.com:587 | Connected — outbound SMTP over TCP is possible from Workers |

Local wall-clock time is not the same as Cloudflare's billed CPU time, but the numbers are clear enough: the existing Python stack sits at or over the Free plan's 10 ms CPU budget for trivial requests, needs 42+ ms CPU for one password hash, and its whole data layer (SQLAlchemy + Alembic + psycopg) would have to be rewritten for D1 regardless.

**Decision:** port the backend to a TypeScript Worker. Business rules, validation messages, permissions, the email state machine and the data model are carried over one-for-one. The FastAPI app stays in the repository, unchanged, for Docker / Render / VPS hosting.

**Framework:** [Hono](https://hono.dev) (≈14 KB, built for Workers, server-side JSX with automatic escaping). Justified because it gives routing, cookies, body parsing and HTML-escaped templates with no runtime cost; no other dependencies besides `qrcode-generator` (MIT, pure JS).

## 3. Target architecture

```
Phone ─QR─▶ https://<name>.workers.dev/r/<slug>
                │
   ┌────────────┴─────────────┐
   │ Cloudflare Static Assets │  /static/* (CSS, JS, fonts, icons) — served without running the Worker
   └────────────┬─────────────┘
                │ everything else
   ┌────────────▼─────────────┐      ┌─────────────────────┐
   │  Worker (TypeScript/Hono)│─────▶│ D1 (SQLite)         │ businesses, users, sessions,
   │  SSR pages + JSON API    │      │ binding: DB         │ feedback, outbox state, audit
   └────────────┬─────────────┘      └─────────────────────┘
                │ waitUntil() after the response / cron every 10 min
   ┌────────────▼─────────────┐
   │ Email: SMTP over TCP     │  Gmail 587 STARTTLS or 465 TLS (cloudflare:sockets)
   │   or HTTPS email API     │  optional (EMAIL_PROVIDER=resend)
   └──────────────────────────┘
```

| Concern | Implementation (`worker/src/…`) |
| --- | --- |
| Routing, middleware | `index.tsx`: per-request settings, CSP nonce, Origin check, security headers, error pages, cron handler |
| Data access | `lib/db.ts`: prepared statements with bound parameters only; `batch()` for atomic multi-statement writes (business + suggestions + audit) |
| Schema | `migrations/0001_initial_schema.sql` — foreign keys with `ON DELETE CASCADE`, CHECK constraints, indexes on every tenant-scoped query (`business_id, created_at`, `email_status`, `read_at`, throttling hashes) |
| Passwords | `lib/crypto.ts`: PBKDF2-SHA256, 100 000 iterations (the reported Workers maximum), 16-byte salt, iteration count stored in each hash so it can be tuned later. Dummy hash for unknown users (constant time). |
| Sessions & CSRF | HttpOnly SameSite=Lax cookie, SHA-256 token hash in D1, per-session CSRF token, pre-login double-submit token, Origin check |
| Tenancy | `lib/auth.ts` `ensureBusinessAccess`: membership checked server-side; other tenants get 404 |
| Rate limiting | D1 counts of keyed HMAC hashes (IP, email) — login and feedback; burst cap per business; duplicate suppression |
| Spam | HMAC-signed, time-stamped form token bound to the business slug; honeypot; link limit |
| Email | `lib/notify.ts` + `lib/smtp.ts`: atomic claim (`UPDATE … WHERE status IN (pending, failed)`), transient/permanent classification, 2 inline attempts in `waitUntil`, cron sweeper up to 6, manual retry, "sent" only after SMTP 250 / API 2xx |
| QR / print | `lib/qr.ts`: QR matrix (`qrcode-generator`, level Q, 4-module quiet zone) → SVG, 1-bit PNG (zlib via `CompressionStream`), 54×86 mm card (SVG + PDF), A4 sheet of 9 with crop marks (PDF). Vector PDF with Helvetica metrics; no images or native code. |
| UI | `ui/*.tsx` server-rendered with Hono JSX; `public/static/css/{ui,app,review}.css`; `public/static/js/{app,review}.js` |
| i18n | Customer page in English, Hindi and Marathi (`lib/i18n.ts`), switchable without reload; cookie remembers choice |
| First admin | `/setup` page gated by the `SETUP_TOKEN` secret; disappears once an admin exists (no shell needed on Free) |

### Why server-side QR/PDF is fine on Free
The card PDF is a few kilobytes of drawing commands plus one QR matrix computation; the PNG is ~150 KB of bits compressed by the runtime's native deflate. Locally the full `/card.pdf` request completes in single-digit milliseconds of wall time; there is no image library, font file or rasteriser involved. Heavy rasterisation (the old Pillow/ReportLab approach) is gone.

### Email on Cloudflare
- **SMTP (default for Gmail):** Workers can open TCP sockets with `connect()`; Cloudflare blocks only port 25. The client speaks STARTTLS on 587 or implicit TLS on 465, AUTH PLAIN/LOGIN, one recipient, multipart/alternative. Verified locally against a fake SMTP server (auth, sender, recipient, Reply-To, escaped HTML) and against smtp.gmail.com:587 connect from the Python probe. **Live Gmail delivery from a deployed Worker has not been tested** (no credentials used); see CLOUDFLARE_DEPLOYMENT.md §N.
- **HTTPS API (optional):** `EMAIL_PROVIDER=resend` sends through Resend's REST API with `RESEND_API_KEY` and a verified `EMAIL_FROM`. Off by default.
- **None:** feedback is stored and shown as *Email pending — delivery is not configured*.

## 4. Free-plan fit (from Cloudflare's limits page, 2026-11-01)

| Limit (Free) | ReviewScan usage |
| --- | --- |
| 100 000 Worker requests/day | Customer page = 1 Worker request; CSS/JS/fonts/icons are static assets (free, unlimited, do not run the Worker) |
| 10 ms CPU per request | Normal pages: HTML rendering + a few D1 queries (I/O time is not CPU). **Risk:** sign-in, setup and password changes run PBKDF2 (100 000 iterations). Cloudflare allows "infrequent" overruns; sustained overruns return error 1102. Lower `PBKDF2_ITERATIONS` (min 10 000) only if you see 1102 on sign-in. |
| 128 MB memory, 1 s startup | Bundle ≈200 KB; no WASM |
| 50 subrequests, 6 connections | ≤2 SMTP connections per feedback |
| `waitUntil` 30 s | 2 attempts × 10 s timeout + back-off fits |
| 5 cron triggers/account | Uses 1 (`*/10 * * * *`) |
| D1: 10 DBs, 500 MB each, 50 queries/invocation, 100 bound params | Largest page ≈8 queries; no query binds more than ~10 parameters |
| D1 Time Travel 7 days | Point-in-time restore for a week; plus `wrangler d1 export` backups |

## 5. What changed compared with V2 behaviour

- Same: every route, rule, validation message, tenant check, email state and QR output type.
- New: Hindi/Marathi customer UI, optional topics and phone on private feedback, read/unread toggle, collapsible sidebar, account menu, "Needs attention" dashboard panel, card SVG download, `/setup` first-run page.
- Different: passwords use PBKDF2 (Workers-native) instead of Argon2; V2 password hashes cannot be imported — users are re-created (§ export script). V2's CLI commands (`manage.py`) map to `wrangler d1 execute` / the admin UI (see deployment guide).
- Not on Cloudflare: Docker/uvicorn, Alembic (replaced by D1 migrations), the FastAPI `manage.py` CLI.

## 6. Environments and data separation

| Environment | Database | How |
| --- | --- | --- |
| Local dev | `.wrangler/state` (local D1) | `npm run dev` |
| Tests | Fresh temp directory per run (`--persist-to`) | `python -m pytest` in `worker/` |
| Production | Remote D1 `reviewscan` | `npx wrangler deploy`, migrations with `--remote` |
| Preview (optional) | Same Worker, versions only | `npx wrangler versions upload` (shares the production D1 binding — use test businesses only) |

Nothing in this branch migrates or deletes existing data automatically.
