# Security

## Cloudflare Worker (`worker/`)

The Worker keeps every control listed below for the Docker version, with these runtime differences:

| Area | Worker implementation |
| --- | --- |
| Passwords | PBKDF2-HMAC-SHA256 via Web Crypto, 100 000 iterations, 16-byte random salt, cost stored per hash; constant-time comparison; dummy hash for unknown users |
| Secrets | Cloudflare secrets (`SECRET_KEY`, `SETUP_TOKEN`, `SMTP_PASSWORD`, `RESEND_API_KEY`); never in `wrangler.jsonc`, Git or the client. Local `.dev.vars` is git-ignored. Production refuses to serve pages without a strong `SECRET_KEY`. |
| First admin | `/setup` requires `SETUP_TOKEN`, is throttled, and returns 404 once any admin exists |
| Client IP | `CF-Connecting-IP`, set by Cloudflare (stored only as a keyed hash) |
| CSP | Same strict policy; per-request nonce only for the business colour `<style>` |
| Email | SMTP over TLS (STARTTLS 587 / implicit TLS 465) with certificate validation by the runtime; credentials only in secrets; logs contain feedback id and a sanitised reason only |
| Data | D1 with foreign keys and CHECK constraints; all SQL uses bound parameters; multi-step writes use atomic `batch()` |

Operator notes: delete `SETUP_TOKEN` after creating the admin; take regular `wrangler d1 export` backups; D1 Time Travel keeps 7 days on Free.

## Docker / FastAPI version

## Controls in place

| Area | Implementation |
| --- | --- |
| Passwords | Argon2id (`argon2-cffi`). Minimum 12 characters, rejects very repetitive passwords and passwords containing the email name. Unknown-user logins still run a hash check, so timing doesn't reveal which emails exist. |
| Sessions | Random 40-byte token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` automatically when the public URL is https). Only its SHA-256 is stored. 12-hour expiry. Password change, password reset and owner removal revoke sessions. |
| CSRF | Per-session token on every state-changing form; pre-login double-submit token on the sign-in form; Origin header check on all POSTs. |
| Authorization | `/admin/*` requires the admin role. Business-scoped pages check `business_members` server-side and return 404 for other tenants. Covered by `tests/test_tenancy.py`. |
| Login throttling | Failed attempts per IP and per email (keyed hashes), 15-minute window. |
| Public feedback abuse | HMAC-signed, time-stamped form token bound to the business; minimum fill time; hidden honeypot field; per-device-per-business hourly limit; per-business burst limit; duplicate suppression; link-count limit; length limits. |
| Input validation | Pydantic for JSON, explicit validators for forms. Google links must be https on official Google hosts. Website/logo must be https. Slugs restricted and permanent once created. Hex colours validated before use in CSS. |
| XSS | Jinja2 autoescaping everywhere (including HTML email). Strict CSP: `script-src 'self'`, no inline scripts, styles only from `'self'` plus a per-request nonce. Config JSON uses `tojson` (escapes `<`, `>`, `&`). |
| SQL injection | SQLAlchemy parameter binding throughout; `LIKE` searches escape wildcards. |
| Redirects | Post-login `next` accepts only same-site relative paths; other redirects are built server-side. |
| Headers | CSP, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS when https, `Cache-Control: no-store` on signed-in pages. |
| Errors | Friendly HTML/JSON errors; stack traces only in server logs. |
| Secrets | Read from environment only. `.env` is git- and docker-ignored. Production start-up refuses a weak `SECRET_KEY`, a non-https public URL or SQLite. |
| Logging | Notification logs contain only the feedback id and a sanitized error category — never recipients, message text or SMTP credentials (tested). |
| Audit | Business create/update/activate/deactivate/delete, suggestion changes, owner grants/revocations, password resets and CLI actions are recorded. |
| Container | Runs as a non-root user; image excludes tests, docs, `.env` and local databases. |
| Bootstrap | First admin only created when none exists; never resets an existing password. |

## Operator responsibilities

- Generate `SECRET_KEY` randomly and keep it secret. Rotating it signs everyone out and invalidates open review-page form tokens.
- Remove `BOOTSTRAP_ADMIN_PASSWORD` from the environment after the first deploy.
- Use a Google **App Password** for SMTP; revoke it if it leaks.
- Set a retention policy and run `python -m app.manage prune --feedback-days N --yes` on a schedule.
- Back up PostgreSQL (Render paid plans include backups; on a VPS schedule `pg_dump`).
- Publish a contact route for data requests; the `/privacy` page tells customers to contact the business.
- `--forwarded-allow-ips '*'` is correct when only a trusted proxy can reach the app (Render, or Caddy with the app port bound to 127.0.0.1). Don't expose the app port directly to the internet with that setting.

## Known limitations

- Rate limits are database-backed, so they hold across instances, but an attacker with many IP addresses can still submit spam within the limits. Add a CAPTCHA if that happens.
- Logos are loaded from third-party https URLs by the visitor's browser. Use logos you control.
- No two-factor authentication for admin accounts yet.
- No self-service password reset by email (admins reset owner passwords; CLI resets admin passwords).

## Reporting

Report suspected vulnerabilities privately to the repository owner rather than opening a public issue.
