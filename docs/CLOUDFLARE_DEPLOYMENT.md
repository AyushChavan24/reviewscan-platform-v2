# Cloudflare deployment

## Local

```powershell
cd worker
npm ci
Copy-Item .dev.vars.example .dev.vars
npm run db:migrate:local
npm run db:seed:demo:local   # optional; no real Google URL
npm run dev
```

The native AI binding calls the Cloudflare account even from local Wrangler and consumes its quota. Automated tests set `AI_PROVIDER=mock` and never call production AI.

## First production deployment

1. Authenticate: `npx wrangler login`.
2. Create D1 if needed: `npx wrangler d1 create reviewscan`, then put its ID in `wrangler.jsonc`.
3. Set `PUBLIC_BASE_URL` to the actual workers.dev/custom HTTPS origin. Do not guess a domain.
4. Create secrets:

```powershell
npx wrangler secret put SECRET_KEY
npx wrangler secret put SETUP_TOKEN
```

5. Apply and deploy:

```powershell
npm run db:migrate:remote
npm run build
npm run deploy
```

6. Visit `/setup`, use `SETUP_TOKEN` once, then delete it: `npx wrangler secret delete SETUP_TOKEN`.
7. Create a business in `/admin`, enter its official Google Business Profile review link, generate a card, print at 100%, and test-scan it.

The AI configuration follows Cloudflare's native binding contract (`"ai": {"binding":"AI"}` and `env.AI.run`). The configured model is `@cf/google/gemma-4-26b-a4b-it`. Cloudflare documents zero-data-retention for this model, but operators must still review current platform terms and quota in their dashboard before launch.

## Variables

Non-secret: `ENVIRONMENT`, `PUBLIC_BASE_URL`, `AI_PROVIDER`, `AI_MODEL`, `AI_GLOBAL_DAILY_LIMIT`, `AI_IP_HOURLY_LIMIT`, `REVIEW_RETENTION_DAYS`, `SESSION_HOURS`, `PBKDF2_ITERATIONS`, feedback/login limits, and optional email provider settings.

Secrets: `SECRET_KEY`, one-time `SETUP_TOKEN`, and whichever of `SMTP_PASSWORD` or `RESEND_API_KEY` is used. Never commit them.

Production is deployed at `https://reviewscan.reviewscanhq.workers.dev`; the D1 migration and one bounded real AI inference were verified. Authorized operator/QR download, physical scan, SMTP delivery, and native Git build integration remain operator checks. See `docs/DEPLOYMENT_REPORT.md` for evidence and exact outstanding steps.
