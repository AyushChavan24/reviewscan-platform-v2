# Architecture

```text
Customer QR → /r/:slug → Hono Worker → D1 business lookup
                              │
                              ├─ static HTML/CSS/JS customer flow
Generate action ──────────────┼─ quota reservation in D1
                              ├─ Cloudflare Workers AI (Gemma 4)
                              └─ hash/fingerprint + usage metadata in D1

Operator → /admin → DB session + CSRF → business settings / usage / QR exports
```

The production target is `worker/`. Hono renders escaped JSX. Static assets are served from Cloudflare assets. D1 is the only persistent store, and the native `AI` binding is the only review-generation provider in production.

## Customer flow

`GET /r/:slug` reads one active, non-archived business by indexed slug and renders balanced category tags. No AI call occurs during rendering. `POST /api/r/:slug/generate` validates the signed page token, rating, server-owned tags, free text, length, payload size, and capacity. It atomically reserves a usage row before inference.

The model receives a system boundary that treats business/customer fields as untrusted data and permits only supplied details. A normalized SHA-256 hash and compact bigram fingerprint are compared with the latest 60 drafts for that business within the retention window. Exact or ≥0.82 Jaccard-similar wording gets one alternate-structure retry. Full drafts and comments are not stored.

## Data boundaries

- `businesses`: tenant configuration, allowance, active/archive state.
- `ai_usage`: HMAC IP hash, status, regeneration flag, attempt count, model and optional usage units.
- `review_drafts`: business ID, one-way normalized hash, compact fingerprint, non-content metadata and timestamp.
- `users`, `login_sessions`, `business_members`, `audit_logs`: operator security and tenant isolation.
- Legacy feedback/suggestion tables remain for backward compatibility but are not part of the new public AI path.

## Failure behavior

Quota exhaustion returns 429 and leaves manual writing available. Provider timeout/error returns 503 without fabricating a draft. Duplicate retry failure returns the best valid draft with an honest editing note. Clipboard failure exposes selectable text and never hides the independent Google action.

The duplicate system reduces repetition; it cannot guarantee semantic uniqueness when customer experiences are identical.
