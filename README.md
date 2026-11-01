# ReviewScan

A multi-business QR review platform. Each business gets a branded review page, a printable QR card, review-writing suggestions, a private feedback inbox and owner email alerts — all managed from one administrator dashboard.

| Customer page (390 px) | Admin dashboard (1440 px) |
| --- | --- |
| ![Customer rating page](docs/screenshots/after/customer-review-390.png) | ![Admin dashboard](docs/screenshots/after/admin-dashboard-1440.png) |

## Two ways to run it

| | **Cloudflare Worker** (`worker/`) — recommended for the pilot | **Docker / FastAPI** (repository root) |
| --- | --- | --- |
| Hosting | Cloudflare Workers Free + D1 + Static Assets | Render, Hostinger VPS or any Docker host + PostgreSQL |
| UI | ReviewScan 3 redesign | V2 interface |
| Email | SMTP over Cloudflare TCP sockets (Gmail 587/465) or HTTPS API | FastAPI-Mail over SMTP |
| Guide | [CLOUDFLARE_DEPLOYMENT.md](CLOUDFLARE_DEPLOYMENT.md) | [RENDER_DEPLOYMENT.md](RENDER_DEPLOYMENT.md) |
| Design notes | [docs/CLOUDFLARE_ARCHITECTURE.md](docs/CLOUDFLARE_ARCHITECTURE.md), [docs/REDESIGN.md](docs/REDESIGN.md) | [ARCHITECTURE.md](ARCHITECTURE.md) |

Both implement the same business rules, tenant isolation and email state machine. The data stores are separate; `worker/scripts/export_v2_to_d1.py` copies businesses (and, if you choose, feedback) from the Docker version into D1.

### Cloudflare quick start (local)

```powershell
cd worker
npm ci
copy .dev.vars.example .dev.vars
npm run db:migrate:local
npm run db:seed:demo:local     # optional demo data, no accounts
npm run dev                    # http://127.0.0.1:8787/setup
```

The rest of this README describes the Docker/FastAPI version.

## How it works

1. A customer scans the QR code on a counter card and lands on `/r/<business-slug>`.
2. They tap a star rating.
3. **4–5 stars:** they pick a suggested sentence (or write their own), edit it, confirm it describes their own experience and tap **Copy & post on Google**. The text is copied and Google's review page opens; the customer pastes and posts it themselves. ReviewScan never posts for anyone.
4. **1–3 stars:** a private feedback form is shown first, and a **Write a Google review** button stays visible too (no review gating).
5. Private feedback is saved to PostgreSQL, then the business owner is emailed. If email fails, the feedback is still saved and the email can be retried.

## Stack

Python 3.12 · FastAPI · SQLAlchemy 2 · Alembic · PostgreSQL (SQLite for quick local runs) · Jinja2 templates · plain CSS/JS (no build step) · FastAPI-Mail over SMTP · qrcode + ReportLab · Pytest + Playwright. One Docker web service plus one PostgreSQL database.

See [ARCHITECTURE.md](ARCHITECTURE.md), [SECURITY.md](SECURITY.md), [TESTING.md](TESTING.md) and [RENDER_DEPLOYMENT.md](RENDER_DEPLOYMENT.md).

## Local setup

Commands are shown for PowerShell on Windows; on macOS/Linux use `source .venv/bin/activate` and `cp` instead of `copy`.

```powershell
# 1. Install
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt

# 2. Configure
copy .env.example .env
# edit .env: set SECRET_KEY, and optionally DATABASE_URL / SMTP_*

# 3. (Optional) PostgreSQL in Docker instead of SQLite
docker compose up -d db
# then in .env: DATABASE_URL=postgresql://reviewscan:reviewscan@127.0.0.1:5433/reviewscan

# 4. Create tables
alembic upgrade head

# 5. Create the first administrator (prompts for a password, min 12 characters)
python -m app.manage create-admin --email you@example.com

# 6. Run
uvicorn app.main:app --reload --port 8000
```

Open http://127.0.0.1:8000/login.

> Phones can't open `127.0.0.1`. To scan a QR code from a phone on the same Wi-Fi, set `PUBLIC_BASE_URL=http://<your-PC-LAN-IP>:8000` and start uvicorn with `--host 0.0.0.0`. Printed cards must use your public https domain.

## Everyday tasks

**Create a business:** Dashboard → **Add business**. Type the name; the review-page address (slug) is suggested and checked for conflicts as you type. Paste the Google review link, add the owner's email, optionally a logo URL and accent colour, then **Create business**. Default review suggestions for the chosen industry are added automatically.

**Get the Google review link:** in Google Business Profile, open **Ask for reviews** (or **Get more reviews**) and copy the link (`https://g.page/r/.../review`). Only official Google links (`g.page`, `*.google.com`, `maps.app.goo.gl`, `goo.gl`, `g.co`) are accepted.

**QR codes:** open the business → **QR code**. Download the 54 × 86 mm card PDF, an A4 sheet of 9 cards with crop marks, a PNG or an SVG. Print at 100% scale and test-scan a printed copy before handing cards out. The code points to `PUBLIC_BASE_URL/r/<slug>`.

**Give an owner access:** business page → **Owner access** → enter their email and a temporary password. Owners sign in at `/owner/login` and only see their own business's feedback and QR code.

**Edit suggestions:** business page → **Review suggestions** → **Edit**. Add, reorder or remove sentences. Placeholders such as `[dish]` are rejected.

## Email (Gmail SMTP)

1. Turn on 2-Step Verification for the Gmail account and create an **App Password**.
2. In `.env`: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USERNAME` and `SMTP_FROM` = the Gmail address, `SMTP_PASSWORD` = the app password.
3. Send one test message to an address you control:

```powershell
python -m app.manage test-email --to you@example.com
```

The command reports which stage failed (DNS, connection, STARTTLS, sign-in, acceptance) without printing credentials. "Accepted" means Gmail's server accepted the message — check the inbox (and spam) to confirm delivery.

Port 587 uses STARTTLS and port 465 uses SSL/TLS. **Render Free blocks outbound SMTP** — see [RENDER_DEPLOYMENT.md](RENDER_DEPLOYMENT.md#smtp-on-render).

## Management commands

```text
python -m app.manage bootstrap-admin               # first admin from BOOTSTRAP_ADMIN_* (only if none exists)
python -m app.manage create-admin --email E        # interactive
python -m app.manage reset-password --email E      # interactive, signs the user out everywhere
python -m app.manage disable-user --email E
python -m app.manage test-email --to E
python -m app.manage retry-notifications           # retry eligible pending/failed emails now
python -m app.manage prune --feedback-days 365 --yes
python -m app.manage import-v1 --source-url sqlite:///C:/path/to/review_platform.db [--include-feedback]
python -m app.manage check-db
```

`import-v1` copies businesses and suggestions from the original ReviewScan database. It never copies user accounts or passwords; private feedback is copied only with `--include-feedback`.

## Tests

```powershell
pytest                       # backend + JS unit tests (SQLite)
pytest tests/e2e             # browser tests + screenshots (Playwright Chromium)
```

Details, PostgreSQL runs and current results: [TESTING.md](TESTING.md).

## Deploy

- **Render (testing):** [RENDER_DEPLOYMENT.md](RENDER_DEPLOYMENT.md)
- **VPS such as Hostinger (production with SMTP):** [RENDER_DEPLOYMENT.md → Moving to a VPS](RENDER_DEPLOYMENT.md#moving-to-a-vps-hostinger)

## Licences

Icons: [Lucide](https://lucide.dev) (ISC, `app/static/LICENSE-lucide.txt`). Fonts: Inter and Manrope (SIL Open Font License). Accessibility tests vendor axe-core (MPL-2.0) under `tests/e2e/vendor`.
