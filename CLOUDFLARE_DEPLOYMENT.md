# Deploying ReviewScan on Cloudflare (Workers Free + D1)

This deploys the `worker/` application: one Cloudflare Worker, its static assets, and one D1 database. Everything here works on the **Workers Free** plan. Values in `<ANGLE_BRACKETS>` are placeholders you replace.

> The Docker/FastAPI version in the repository root is unchanged and still deploys with [RENDER_DEPLOYMENT.md](RENDER_DEPLOYMENT.md) (Render or a VPS). You don't need Render for Cloudflare.

**What you need:** a Cloudflare account, Node.js 20+ on your PC, and this repository cloned. All commands run from the `worker/` folder unless stated.

```powershell
cd worker
npm ci
```

---

## A. Create a Cloudflare account
1. Go to <https://dash.cloudflare.com/sign-up>, sign up with email and password, and verify your email.
2. In the dashboard open **Workers & Pages**. The first time, Cloudflare asks you to choose a **workers.dev subdomain** (for example `ayush`). Your site will be `https://reviewscan.<subdomain>.workers.dev`.
3. On your PC, sign Wrangler in (opens a browser window):
   ```powershell
   npx wrangler login
   npx wrangler whoami
   ```

## B. Create the D1 database
```powershell
npx wrangler d1 create reviewscan
```
Copy the printed `database_id` (a UUID). Dashboard alternative: **Storage & Databases → D1 SQL Database → Create** → name `reviewscan`.

## C. Configure the D1 binding
Open `worker/wrangler.jsonc` and replace the placeholder:
```jsonc
"d1_databases": [{ "binding": "DB", "database_name": "reviewscan", "database_id": "<YOUR_DATABASE_ID>", "migrations_dir": "migrations" }]
```
Commit this change (the ID is not a secret). The Worker reads the database as `env.DB`.

## I. Run the database migrations (do this before the first deploy)
```powershell
npx wrangler d1 migrations list DB --remote     # shows what is pending
npx wrangler d1 migrations apply DB --remote    # applies only migrations not yet applied
```
Wrangler records applied migrations in a `d1_migrations` table, so re-running is safe and only applies new files. Before applying future migrations to a database with real data, note a restore point:
```powershell
npx wrangler d1 time-travel info DB
```

## E. Configure secrets
Secrets are encrypted by Cloudflare and never appear in Git, the bundle or the browser.

```powershell
# a long random value for signing sessions and form tokens
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
npx wrangler secret put SECRET_KEY        # paste the value
npx wrangler secret put SETUP_TOKEN       # any long random value; used once at /setup
```
Dashboard alternative: **Workers & Pages → reviewscan → Settings → Variables and Secrets → Add → Type: Secret**.

Non-secret settings live in `wrangler.jsonc` → `vars` (edit, commit, redeploy):

| Variable | Default | Meaning |
| --- | --- | --- |
| `ENVIRONMENT` | `production` | Refuses to run without a strong `SECRET_KEY` |
| `PUBLIC_BASE_URL` | empty | Leave empty to use the address the site is opened on (the workers.dev URL). Set to `https://reviews.<yourdomain>` once a custom domain is live. Used in QR codes and email links. |
| `EMAIL_PROVIDER` | `smtp` | `none`, `smtp` or `resend` (see N) |
| `PBKDF2_ITERATIONS` | `100000` | Password hashing cost (10 000–100 000) |

> Wrangler replaces dashboard-edited **variables** with the values in `wrangler.jsonc` on every deploy. Keep non-secret settings in the file. **Secrets are never overwritten** by deploys.

## G. Deploy to workers.dev (from your PC)
```powershell
npx wrangler deploy
```
The output ends with `https://reviewscan.<subdomain>.workers.dev`. A dry run that bundles without uploading (also used as the CI build check): `npm run build`.

## D & F. Deploy automatically from the private GitHub repository (optional)
1. **Workers & Pages → reviewscan → Settings → Builds → Connect** (or **Create application → Import a repository** for a new Worker).
2. Authorise the Cloudflare GitHub app for **only** the `reviewscan-platform-v2` repository.
3. Build settings:

| Field | Value |
| --- | --- |
| Project / Worker name | `reviewscan` (must equal `name` in `wrangler.jsonc`) |
| Production branch | `main` (use `feat/reviewscan-cloudflare-redesign` while testing) |
| Root directory | `worker` |
| Build command | `npm ci` |
| Deploy command | `npx wrangler deploy` |
| Non-production branch command | `npx wrangler versions upload` (creates preview URLs without changing the live site) |

4. **Save and Deploy.** Each push to the production branch deploys a new version.

Run migrations from your PC (step I) whenever a new file appears in `worker/migrations/`, before or right after the deploy that needs it. Previews share the production D1 database — use test businesses only when trying a preview.

## H. Verify the public application
```powershell
curl https://reviewscan.<subdomain>.workers.dev/healthz     # {"status":"ok"}  (no database)
curl https://reviewscan.<subdomain>.workers.dev/readyz      # {"status":"ok"}  (checks D1)
```
Open the site: you are redirected to **/setup** (no administrator yet). Live logs: **Workers & Pages → reviewscan → Logs**, or `npx wrangler tail`.

If you see *"ReviewScan needs configuration"*, the page lists exactly which secret is missing.

## J. Create the first administrator
1. Open `https://reviewscan.<subdomain>.workers.dev/setup`.
2. Enter the `SETUP_TOKEN` value, your name, email and a password (12+ characters, not containing your email name).
3. You are signed in. `/setup` now returns "Setup is already complete" forever — it never creates a second admin and never changes a password.
4. Remove the token: `npx wrangler secret delete SETUP_TOKEN`.

Forgot the admin password later? Create a fresh hash and update it with SQL:
```powershell
node -e "const c=require('crypto');const s=c.randomBytes(16);const h=c.pbkdf2Sync(process.argv[1],s,100000,32,'sha256');console.log(['pbkdf2_sha256',100000,s.toString('base64url'),h.toString('base64url')].join('$'))" "<NEW-PASSWORD>"
npx wrangler d1 execute DB --remote --command "UPDATE users SET password_hash='<HASH-FROM-ABOVE>' WHERE email='<you@example.com>'; DELETE FROM login_sessions;"
```

## K. Test business creation
1. **Businesses → Add business**. Type a name; the review-page address is suggested and checked as you type.
2. Paste the Google review link (Google Business Profile → **Ask for reviews** → copy link).
3. Add the owner's email and a brand colour → **Create business**.
4. Optional: **Owner access → Grant access** with the owner's email and a temporary password. Owners sign in at `/owner/login`.

## L. Generate and scan a real QR code
1. Open the business → **QR code** (or **QR codes** in the sidebar).
2. The link under the QR must start with your `https://…workers.dev` address (or your custom domain). If it says *Don't print this yet*, `PUBLIC_BASE_URL` points somewhere local.
3. Download **Card PDF** (54 × 86 mm) or **A4 sheet PDF** (9 cards with crop marks), print at **100% / actual size**, and scan the printout with two different phones.
4. PNG and SVG downloads are available for designers and print shops.

## M. Check feedback persistence
1. On a phone, open the review page, choose 1–3 stars and send private feedback.
2. In the admin: **Feedback** shows the message; the owner's **Inbox** shows it too.
3. From your PC:
   ```powershell
   npx wrangler d1 execute DB --remote --command "SELECT id, business_id, rating, email_status, created_at FROM feedback ORDER BY id DESC LIMIT 5"
   ```
4. With email off, the status is *Email pending — delivery is not configured*. That's expected; the feedback is safely stored.

## N. Configure optional email delivery
**Option 1 — Gmail over SMTP (keeps your existing setup).** Workers can open TCP connections; Cloudflare blocks only port 25.
1. In Gmail: turn on 2-Step Verification and create an **App Password**.
2. In `wrangler.jsonc` → `vars`: `"EMAIL_PROVIDER": "smtp"`, `"SMTP_HOST": "smtp.gmail.com"`, `"SMTP_PORT": "587"`, and `"SMTP_SECURITY": "starttls"`. These are already the production defaults.
3. Store every Gmail-specific value as a Worker secret (not in `vars`): `npx wrangler secret put SMTP_USERNAME`, `npx wrangler secret put SMTP_PASSWORD`, and `npx wrangler secret put SMTP_FROM`. Use the same Gmail address for username and from-address unless Gmail has a separately verified send-as address.
4. `npx wrangler deploy`.
5. **Account settings → Email delivery → Send a test email to me.** It reports the failing stage (connection, sign-in, sender, recipient) without revealing credentials. "Accepted" means Gmail took the message — check the inbox and spam folder.

**Option 2 — HTTPS email API (Resend).** Set `"EMAIL_PROVIDER": "resend"` and `"EMAIL_FROM": "ReviewScan <alerts@<your-verified-domain>>"`, then `npx wrangler secret put RESEND_API_KEY`. Resend has its own free tier and requires a verified sending domain.

How delivery behaves: the customer gets their confirmation immediately; email is attempted after the response (2 quick tries), then every 10 minutes by the cron trigger for temporary failures (up to 6 tries). Wrong passwords and rejected addresses are not retried automatically — fix the setting and press **Retry email now** on the message. A message is only marked *sent* after the mail service accepts it.

**Not yet verified:** live Gmail delivery from a deployed Worker was not tested in development (no real credentials were used). The SMTP client was tested end-to-end against a local SMTP server in the Cloudflare runtime, and a TCP connection to `smtp.gmail.com:587` from the Workers runtime was confirmed.

## O. Connect a custom domain later
1. Add your domain to Cloudflare (**Websites → Add a site**, change nameservers at your registrar).
2. **Workers & Pages → reviewscan → Settings → Domains & Routes → Add → Custom domain** → `reviews.<yourdomain>`.
3. Set `"PUBLIC_BASE_URL": "https://reviews.<yourdomain>"` in `wrangler.jsonc` and deploy.
4. Re-download and reprint QR cards **only after** this change — printed codes contain the full address.

## P. Back up and restore data
```powershell
# full SQL backup (schema + data) to a local file
npx wrangler d1 export DB --remote --output=backups/reviewscan-<DATE>.sql
# data only
npx wrangler d1 export DB --remote --no-schema --output=backups/reviewscan-data-<DATE>.sql
```
Restore options:
- **Point in time (last 7 days on Free):** `npx wrangler d1 time-travel restore DB --timestamp=<UNIX_OR_RFC3339_TIME>` (or `--bookmark=<BOOKMARK>` from `time-travel info`).
- **From a backup file into a new database:** `npx wrangler d1 create reviewscan-restore`, then `npx wrangler d1 execute reviewscan-restore --remote --file=backups/reviewscan-<DATE>.sql`, point `database_id` at it and deploy.

Keep backups outside the repository (`worker/backups/` is git-ignored). Store them somewhere private.

**Moving data from the Docker/PostgreSQL version:** `python worker/scripts/export_v2_to_d1.py --source-url <POSTGRES_URL> --out v2-export.sql [--include-feedback]` writes a SQL file for an empty, migrated D1 database (`npx wrangler d1 execute DB --remote --file=../v2-export.sql`). User accounts are not exported — create the admin at `/setup` and re-grant owner access. Do this only with your approval and real backups.

## Q. Roll back a deployment
```powershell
npx wrangler deployments list           # recent deployments and version IDs
npx wrangler rollback                   # back to the previous version
npx wrangler rollback <VERSION_ID>      # or a specific one
```
Dashboard: **Workers & Pages → reviewscan → Deployments → … → Rollback**. Rollbacks change code only; D1 data and schema stay as they are. Migrations in this project only add tables/columns; to undo data changes use Time Travel (P).

---

## Free plan limits that matter
- **100 000 Worker requests/day.** CSS, JS, fonts and icons are static assets and don't count as Worker requests.
- **10 ms CPU per request.** Normal pages are well under it. Sign-in and password changes use PBKDF2 hashing, which can exceed it occasionally; Cloudflare tolerates infrequent overruns. If sign-in returns *Error 1102*, lower `PBKDF2_ITERATIONS` (for example `60000`) and redeploy — existing passwords keep working because each hash stores its own cost.
- **D1:** 500 MB per database, 50 queries per request, Time Travel 7 days.
- **Cron triggers:** 5 per account (ReviewScan uses 1).

## Local development
```powershell
cd worker
npm ci
copy .dev.vars.example .dev.vars          # local-only secrets (git-ignored)
npm run db:migrate:local
npm run db:seed:demo:local                # optional demo businesses and feedback (no accounts)
npm run dev                               # http://127.0.0.1:8787 → /setup with the token from .dev.vars
```
Tests: see [TESTING.md](TESTING.md#cloudflare-worker).
