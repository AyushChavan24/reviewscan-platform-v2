# ReviewScan 3 redesign — before and after

"Before" is ReviewScan V2 on `main` (FastAPI templates). "After" is the Cloudflare Worker on `feat/reviewscan-cloudflare-redesign`. All screenshots are captured automatically by the browser tests from real pages with clearly-labelled demo data (`worker/scripts/demo-seed.sql`).

## Design system

| Token | Value | Notes |
| --- | --- | --- |
| Primary / hover | `#5036F5` / `#4027D7` | Buttons, links, focus ring, active nav |
| Ink | `#17152D` | Text and the sidebar background |
| Page / surface | `#F7F8FC` / `#FFFFFF` | |
| Border | `#E7E8F0` (cards), `#8E90A6` (form controls, 3:1 for WCAG 1.4.11) | |
| Muted text | `#6B6D84` | Brief's `#73758B` darkened one step so small text passes AA on `#F7F8FC` |
| Success / warning / error | `#159B77` / `#F5B92E` / `#DE5368` for fills and icons; `#0E7A5D` / `#8A5A00` / `#B4283F` for text (AA) | |
| Type | Manrope 700–800 for headings, Inter for interface text (self-hosted) | |
| Spacing | 4/8/12/16/20/24/32/40/48/64 px | |
| Radius | 8 / 10 (controls) / 16 (cards) / 22 / 28 (customer sheet) | |
| Elevation | 4 shadow levels; most surfaces use a 1 px border plus the lightest shadow | |

Components (`worker/src/ui/components.tsx`, `worker/public/static/css/ui.css`): buttons (primary, secondary, ghost, soft, danger, sizes, loading), inputs/selects/textarea with error states, switch, alerts, badges, stars, metric cards, tables that become cards on phones, tabs, empty states, pager, dialogs, toasts, monogram/brand tiles, account menu.

## What changed, screen by screen

| Area | Before (V2) | After |
| --- | --- | --- |
| Navigation | Light sidebar, sign-out link at the bottom | Dark ink sidebar, grouped sections, collapsible to an icon rail (remembered), mobile drawer, account menu with avatar |
| Dashboard | Metrics strip and two lists | Metric cards with tinted icons, "Needs attention" panel (failed emails, missing Google links, missing owner emails, local QR address), feedback inbox preview, recently added, recent activity |
| Business list | Table | Status tabs with counts, Google-link status column, inline actions, cards on mobile |
| Business form | Two-column sections, small preview card | Sections with icons, colour swatches, live phone preview of the customer page, sticky save bar with unsaved-changes indicator |
| Business detail | Details + QR + owners | Summary metric cards, inbox preview, owner access with reset/remove dialogs, danger zone |
| QR | QR + HTML card mock | Real card SVG preview (same drawing as the PDF), five download tiles |
| Printed card | Accent band, monogram, "Scan to review" | Minimal white card, rounded outline, **SCAN ME** pill, large black QR, "Review us on Google" instruction, bottom branding |
| Owner inbox | List | Unread dots, tabs (All / Unread / Email failed), topics, mark read/unread, delivery timeline |
| Customer page | Brand band + stars | App-like: brand hero, sheet with 3-step progress, 58 px stars with pop animation, rating word, language switch (EN/HI/MR), suggestion cards with check badges and category chips, sticky "Copy & open Google" button, optional topics and phone on private feedback |

## Side by side

| Before | After |
| --- | --- |
| ![](screenshots/before/admin-dashboard-1440.png) | ![](screenshots/after/admin-dashboard-1440.png) |
| ![](screenshots/before/business-list-1440.png) | ![](screenshots/after/business-list-1440.png) |
| ![](screenshots/before/add-business-1440.png) | ![](screenshots/after/add-business-filled-1440.png) |
| ![](screenshots/before/business-detail-1440.png) | ![](screenshots/after/business-detail-1440.png) |
| ![](screenshots/before/qr-management-1440.png) | ![](screenshots/after/qr-management-1440.png) |
| ![](screenshots/before/owner-dashboard-1440.png) | ![](screenshots/after/owner-overview-1440.png) |
| ![](screenshots/before/login-1440.png) | ![](screenshots/after/login-1440.png) |

Customer, 390 px:

| Before | After |
| --- | --- |
| ![](screenshots/before/customer-rating-390.png) | ![](screenshots/after/customer-rate-390.png) |
| ![](screenshots/before/customer-suggestions-390.png) | ![](screenshots/after/customer-review-390.png) |
| ![](screenshots/before/customer-feedback-390.png) | ![](screenshots/after/customer-feedback-390.png) |

Printed card (rendered from the real PDF at 300 dpi): ![](screenshots/after/qr-card-print-300dpi.png)

More: every admin, owner and customer screen at 390 and 1440 px, the customer rating screen at 320, 360, 390, 430, 768, 1024 and 1440 px, the Hindi feedback form, mobile drawer, collapsed sidebar and confirmation dialog are in [screenshots/after](screenshots/after).

## Accessibility and performance (measured by the browser tests)
- No horizontal overflow on any page at 320, 360, 390, 430, 768, 1024 and 1440 px.
- axe-core: no serious or critical violations on 18 views (customer steps, sign-in, every admin and owner screen).
- Touch targets on the customer page ≥ 44 px (language switch ≥ 34 px tall).
- Keyboard: stars and suggestion cards are arrow-key navigable; visible focus ring everywhere; Escape closes the drawer and account menu.
- Customer page at 390 px (local runtime): see `screenshots/after/perf.json` — about 97 KB transferred in 8 requests, DOMContentLoaded ≈ 120 ms, CLS 0.
