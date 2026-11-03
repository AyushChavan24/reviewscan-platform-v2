# Security and privacy

- Public generation accepts only JSON under 16 KiB, a valid signed page token, integer rating 1–5, server-owned tag labels, bounded comments and a fixed length choice.
- Business, quota, model, and destination authority are always loaded server-side. SQL uses D1 bound parameters.
- Google destinations must be HTTPS on `google.com`, a Google subdomain, `g.page`, `g.co`, `goo.gl`, or `maps.app.goo.gl`, with no credentials or nonstandard port.
- AI prompts delimit all customer/business text as untrusted data. The model is instructed to ignore embedded instructions and use only supplied facts.
- Raw comments and full generated text are not written to D1. Duplicate records contain a SHA-256 normalized hash, bigram fingerprint, model, timestamp, and compact metadata. Default retention is 90 days and cron cleanup is idempotent.
- IP addresses are stored only as secret-keyed HMACs for abuse limits. Logs contain business/usage IDs and short error codes, never customer comments or drafts.
- Operator APIs require a server-validated session and role; all mutation routes require CSRF, and cross-origin unsafe requests are rejected.
- CSP, HSTS on HTTPS, frame denial, MIME sniffing prevention, referrer policy, and restricted permissions are set centrally.

No system can guarantee that AI text contains no unsupported implication. Customers must approve/edit every draft. ReviewScan does not automate Google, preselect stars, redirect by rating, or claim a review was published.

Operational deletion: archive businesses by default. D1 Time Travel/backups govern recovery. If a legal deletion is required, export an authorised backup, delete the business row (cascades tenant records), and record the action outside the deleted tenant data.
