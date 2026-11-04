# Production deployment report

Report date: 2026-11-04 (Asia/Calcutta).

## Deployment identity

- GitHub repository: https://github.com/AyushChavan24/reviewscan-platform-v2 (private)
- Branch: `feat/reviewscan-cloudflare-redesign`
- Deployed application commit: `0b9bc67f805ef6222942f42cb8a6155c94ca83f6`
- Cloudflare account ID: `a8df4bdc3d7c337fb3896f2e63138e29`
- Worker: `reviewscan`
- Production URL: https://reviewscan.reviewscanhq.workers.dev
- Production version used for the recorded live tests: `4261417c-97df-4a54-925b-cfab2ac53cf4` (a final synchronization deployment is recorded in the handoff)
- D1 database: `reviewscan` (`028e0a02-584e-4e16-9b5b-0bdc17a82ec2`)
- Workers AI binding/model: `AI` / `@cf/google/gemma-4-26b-a4b-it`

The completed application and the subsequent Gemma response-parser fix were committed and pushed without force-pushing. The remote branch matched the deployed application commit when production verification was performed. This report is a later documentation-only change.

## Database and production configuration

The production database contained two businesses and two users before migration. A pre-migration export was created locally at `worker/backups/reviewscan-pre-ai-20261103.sql`; that backup is ignored by Git and was not uploaded.

Migration `0002_ai_review_assistant.sql` was reviewed as additive and then applied remotely. It added the per-business AI allowance/archive columns plus the `ai_usage` and `review_drafts` tables and their indexes. Wrangler now reports no pending migrations. Existing business/user row counts were preserved, and the database size after verification was 176,128 bytes.

The production Worker has the D1, static-assets and native Workers AI bindings. Secret names present in Cloudflare are `SECRET_KEY`, `SETUP_TOKEN`, `SMTP_FROM`, `SMTP_PASSWORD`, and `SMTP_USERNAME`; values were not read, printed, or committed. The setup endpoint is closed with a safe 404 because an administrator already exists. Unauthenticated `/admin` and `/admin/qr` requests redirect to sign-in.

`SETUP_TOKEN` remains configured from the pre-existing deployment. Once the operator has confirmed access and retained a recovery procedure, it should be removed with `npx wrangler secret delete SETUP_TOKEN` as documented. This report does not remove an existing recovery credential without operator confirmation.

## Verification performed

Local validation completed before deployment:

- `npm ci`: passed.
- `npm run typecheck`: passed.
- JavaScript unit tests: 6 passed.
- Complete Python/Playwright/workerd/D1/QR suite: 137 passed in 193.43 seconds.
- Focused AI platform tests after the production parser fix: 9 passed.
- `npm audit --omit=dev`: 0 vulnerabilities.
- Wrangler production dry-run: passed; D1, AI and static-assets bindings detected, 227.77 KiB upload / 72.04 KiB gzip after the final code fix.

Production checks:

- `GET /healthz` and `GET /readyz`: 200 JSON.
- Existing business route `/r/makeitindiadigital`: 200 over HTTPS with branding and 19 business-category tags.
- Invalid business route: safe 404.
- Static JavaScript and CSS: 200.
- Unauthorized admin and QR management: 303 to `/login`; setup: 404.
- Chromium at 360x800, 390x844, 768x1024 and 1280x900: rating, tag selection/deselection, optional text, manual draft edit/approval, clipboard copy and HTTPS Google handoff passed; no horizontal overflow or console errors.
- Local coverage confirms ratings 1-5 use the same customer-controlled review path, validation and clipboard fallback work, duplicate detection changes wording, quotas return 429, authentication/tenant boundaries hold, and PNG/SVG/PDF QR exports decode to the expected URL.
- One bounded live Workers AI generation succeeded using Gemma 4. The result preserved the selected positive/mixed experience and improvement detail, did not use the duplicate fallback, and created one minimal draft fingerprint. No raw comment or generated draft is retained in D1.

The first production AI request returned `AI_EMPTY`. Cloudflare's current Gemma chat-completion response places text at `choices[0].message.content`, while the implementation only parsed the legacy `response` field. Commit `0b9bc67` added current and legacy parsing and changed the request to `max_completion_tokens`; type/tests/build passed and version `4261417c-97df-4a54-925b-cfab2ac53cf4` was deployed. The single controlled retry passed. D1 records two failed diagnostic attempts and one successful attempt.

A final synchronization command was once invoked from the repository root, where no Wrangler configuration/assets directory exists, and correctly failed before upload. It was rerun from `worker/`, the configured project directory, and deployed successfully; no production rollback or partial upload was required.

No Google review was submitted. Tests only verified the handoff URL and customer-controlled copy/edit flow.

## Verification not completed

- Authorized production operator login, business create/update and authenticated QR download were not exercised because no production password was available to the deployment session. Existing customer data and credentials were deliberately not reset.
- Production SMTP delivery was not triggered because that would require an authenticated administrative action and an external recipient. Secret presence is confirmed only.
- A QR generated by local integration tests decodes correctly, but an authenticated QR artifact was not downloaded from production and a physical-phone scan was not performed.
- AI regeneration is covered locally but was not repeated against production to avoid unnecessary Workers AI quota use.
- Recent production requests returned no JavaScript or application errors, but a long-running Cloudflare log observation window was not used.

## Automatic deployment

Cloudflare deployment history identifies the current releases as Wrangler deployments, not Git-connected builds. No competing GitHub Actions workflow was added. Cloudflare's native Git connection requires one-time dashboard/GitHub application authorization and remains pending.

To enable it: open Cloudflare Dashboard > Workers & Pages > `reviewscan` > Settings > Builds > Connect; authorize GitHub; select `AyushChavan24/reviewscan-platform-v2`; set the root directory to `worker`; select the intended production branch (currently `feat/reviewscan-cloudflare-redesign`, or the repository's eventual protected release branch); leave the deploy command as `npx wrangler deploy`; and save. Confirm the Worker name remains `reviewscan`, then push a documentation-safe commit and verify a successful build/check before treating automatic deployment as active.

## Free-tier considerations

Limits must be monitored rather than treated as unlimited. At report time, Cloudflare documents 100,000 Worker requests per day on Workers Free, D1 allowances of 5 million rows read and 100,000 rows written per day with 5 GB total storage, and 10,000 Workers AI neurons per day at no charge. The application also enforces business-month, IP-hour and global-day AI limits. Actual model neuron consumption varies with input and output, so the Cloudflare dashboards remain the source of truth.

## Launch decision

**DEPLOYED — VERIFICATION INCOMPLETE**

The GitHub push, safe D1 migration, Cloudflare deployment, public responsive flow, security redirects and one controlled Gemma production inference succeeded. Launch should be promoted to fully verified after an authorized operator performs one create/update cycle, downloads and decodes a production QR artifact, confirms a physical scan, and validates the intended email notification path. Native Git automatic deployment also awaits dashboard authorization.
