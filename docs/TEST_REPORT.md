# Test report

Report date: 2026-11-03.

Commands used:

```powershell
cd worker
npm run typecheck
npm run test:unit
python -m pytest -q
npm run build
```

The integration suite runs against a fresh local D1 database and the actual Wrangler/workerd runtime. `AI_PROVIDER=mock` supplies deterministic drafts; automated tests do not consume Cloudflare AI quota.

Focused tests verified: all ratings 1–5 can generate, negative inputs remain present, unsupported tags and rating-only generation are rejected, hashes/fingerprints do not store tag content, exact duplicates trigger alternate wording, monthly quota returns 429, archives retain records and disable the public route, and no rating-gated feedback screen exists.

Final local results:

- TypeScript: passed (`tsc --noEmit`).
- JavaScript unit tests: 6 passed.
- Complete project virtual-environment suite: **137 passed in 187.75 seconds**. This included real Chromium, responsive widths from 320 to 1440 px, axe checks, workerd/D1 integration, and QR/PDF tests.
- Wrangler production dry-run: passed; 16 static assets, 227.51 KiB upload (71.96 KiB gzip), with D1, AI and assets bindings detected.
- Fresh screenshots: `docs/screenshots/after/customer-rate-*`, `customer-tags-*`, and `customer-review-*`.

Live Workers AI, real Google destinations, Gmail delivery, and public Cloudflare deployment require external credentials and are not represented as passing.
