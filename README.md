# ReviewScan

ReviewScan is a multi-business QR review assistant for Cloudflare. A customer scans a business-specific card, chooses an honest 1–5 rating and genuine experience tags, optionally adds context, reviews an AI-assisted draft, then copies it and opens the business's official Google review page. The customer chooses the Google rating and publishes the review themselves.

There is no customer login, public business registration, billing, Google automation, review gating, or rating-based redirect.

## Production architecture

The commercial target is [`worker/`](worker): TypeScript, Hono, server-rendered JSX, plain CSS/JavaScript, Cloudflare Workers, static assets, Workers AI and one shared D1 database. Every business is resolved by `/r/<permanent-slug>`. The repository-root FastAPI app is retained as a legacy deployment and is not the recommended target.

Workers AI uses `@cf/google/gemma-4-26b-a4b-it` through the native binding. AI runs only after a direct Generate action. D1-backed business/month/IP limits, a usage ledger, and minimal duplicate fingerprints control cost and repetition. Raw comments and full drafts are not persisted.

Read [architecture](docs/ARCHITECTURE.md), [repository audit](docs/REPOSITORY_AUDIT.md), [deployment](docs/CLOUDFLARE_DEPLOYMENT.md), [operator guide](docs/OPERATOR_GUIDE.md), [security/privacy](docs/SECURITY_AND_PRIVACY.md), and [test report](docs/TEST_REPORT.md).

## Local development

Requirements: current Node.js supported by Wrangler, npm, Python 3.12+ for integration tests, and optionally Playwright Chromium.

```powershell
cd worker
npm ci
Copy-Item .dev.vars.example .dev.vars
npm run db:migrate:local
npm run db:seed:demo:local   # optional; intentionally no real Google link
npm run dev                  # http://127.0.0.1:8787/setup
```

Edit `.dev.vars`, choose a long local `SECRET_KEY`, and use `SETUP_TOKEN` once at `/setup` to create the first operator. The AI binding consumes Cloudflare account quota even in local Wrangler. Tests use the deterministic mock instead.

## Create the first business

Sign in at `/admin`, select **Add business**, enter its name/permanent slug/category, paste the official **Ask for reviews** link from Google Business Profile, set branding and allowance, and save. Open its QR page to download SVG, high-resolution PNG, or the 54 × 86 mm card PDF.

The idempotent local demo seed creates `chai-point-cafe`; it does not invent a real Google review destination. Create `vercentlabs` in the operator UI to preserve that pilot URL if it exists in the source data.

## Tests and build

```powershell
cd worker
npm run typecheck
npm run test:unit
python -m pytest -q
npm run build
```

Browser tests run when Playwright Chromium is installed. Production AI is never invoked by the automated suite.

## Deploy

```powershell
cd worker
npx wrangler login
npm run db:migrate:remote
npm run build
npm run deploy
```

Before deployment, verify the D1 ID and `PUBLIC_BASE_URL` in `wrangler.jsonc`, then set at least `SECRET_KEY` and `SETUP_TOKEN` with `wrangler secret put`. See the deployment guide for all variables and the first-run procedure. Never hardcode or commit credentials.

## Known boundaries

Duplicate detection minimizes exact and highly similar recent wording but cannot guarantee semantic uniqueness. Google has no supported external review-text prefill or auto-publish mechanism; clipboard failure therefore shows selectable text and an independent Google button. Live AI, email, Google destinations and deployment must be verified with the operator's own accounts.
