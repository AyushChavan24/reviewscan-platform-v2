# Repository audit

Audit date: 2026-11-03. Target reviewed: `C:\project\reviewall\ReviewScan-V2` on branch `feat/reviewscan-cloudflare-redesign` at baseline commit `cbabe6f`.

The worktree already contained uncommitted SMTP/deployment changes in `CLOUDFLARE_DEPLOYMENT.md`, `worker/.dev.vars.example`, `worker/src/lib/notify.ts`, `worker/src/lib/smtp.ts`, and `worker/wrangler.jsonc`, plus generated validation directories. They were treated as user work and no baseline commit was created.

## Existing architecture

The repository had two complete runtimes:

- Legacy FastAPI/Jinja/SQLAlchemy/PostgreSQL in the repository root, deployed through Docker/Render/VPS.
- Recommended Cloudflare implementation in `worker/`: Hono server-rendered JSX, plain JavaScript/CSS static assets, D1, database sessions, CSRF, tenant membership checks, SMTP/API email, and pure-TypeScript QR/PNG/SVG/PDF generation.

The Worker already provided business CRUD, owner accounts, private-feedback storage, audit logs, notification retries, QR exports, a first-admin setup flow, and responsive admin/customer views. Its public flow used operator-authored review sentences for higher ratings and directed lower ratings to private feedback first. It had no Workers AI binding, generation endpoint, per-business AI allowance, draft fingerprinting, or AI usage ledger. No `vercentlabs` seed or hard-coded route existed; `/r/vercentlabs` works when that slug is created in D1.

## Reusable components

- Hono request/error middleware and secure response headers.
- Prepared D1 helpers, migrations, audit log, DB sessions, CSRF and HMAC helpers.
- Business slug resolution and server-side Google URL allowlist.
- Admin business forms, status management, tenant isolation, and QR download routes.
- QR encoder with four-module quiet zone, level-Q correction, SVG/PNG and 54 × 86 mm print artwork.
- Minimal CSS/JS design system and accessible server-rendered layout.
- Real-workerd integration harness, Playwright suite, fake SMTP server, and deterministic local D1 isolation.

## Features preserved

- One deployment and one D1 database serving businesses by `/r/:slug`.
- Secure operator setup/login, owner access isolation, audit records, branded pages, Google link validation, business activation, QR/card exports, private-feedback API, email retry machinery, and existing deployment scripts.
- The legacy runtime remains available as a historical/fallback implementation; it is not the commercial target.

## Features replaced

- Rating-dependent customer routing was replaced with the same rating → tags → draft/edit → Google path for ratings 1–5.
- Operator-authored public review sentences were replaced by fixed, balanced category tag libraries and grounded Workers AI generation.
- Hard deletion was replaced by recoverable archival (inactive plus timestamp).
- The public privacy notice was updated for AI input, hashed abuse data, and fingerprint retention.

## Features to delete after migration acceptance

The old `review_suggestions` editor, owner feedback inbox, notification stack, and the entire root FastAPI runtime are outside the strict four-part target. They remain because they are interconnected, covered by existing tests, and may contain pilot data/workflows; removing them safely requires an explicit data-retention decision. Generated `worker/dist*` directories are build artefacts and should not be committed. No destructive removal was performed while the worktree was dirty.

## Missing functionality found and implemented

- Workers AI binding and Gemma 4 request contract.
- Six category tag packs (restaurant/café, salon/beauty, hotel, retail, professional services, general).
- Grounded generation validation, manual writing, short/medium length, regeneration, edit/approval, clipboard fallback, and direct Google fallback.
- D1-backed monthly/global/IP limits, successful/failed/regeneration usage, duplicate hashes/fingerprints, bounded retry, retention cleanup, and deterministic mock AI.
- Per-business AI allowance and simple usage summary in operator UI.

## Security findings

- Existing strengths: parameterized SQL, automatic JSX escaping, CSP, origin checking, secure session cookies, CSRF, HMAC IP hashes, strict Google host allowlist, and fail-closed production secrets.
- Fixed: no prior AI prompt boundary, AI input validation, generation throttling, payload limit, minimal AI retention, or stale quota reservation cleanup.
- Remaining: operator authentication is application-managed rather than Cloudflare Access. It is verified server-side and fail-closed, but Access can be added as an outer control. External logo URLs remain allowed by CSP and can disclose a page view to the logo host.

## Deployment follow-up

- Migration `0002_ai_review_assistant.sql` was safely applied to the existing D1 database and Wrangler reports no pending migrations.
- The D1 ID, `PUBLIC_BASE_URL`, secret presence, public deployment, and one bounded live Cloudflare AI call were verified during production deployment.
- Existing businesses and their configured Google destinations were preserved; no production customer data was invented or overwritten.
- Authorized production admin CRUD, authenticated QR download/physical scan, SMTP delivery, and Cloudflare's one-time native GitHub integration authorization remain operator checks. See `docs/DEPLOYMENT_REPORT.md`.
