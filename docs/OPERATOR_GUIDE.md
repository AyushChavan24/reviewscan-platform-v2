# Operator guide

1. Sign in at `/admin`. There is no public operator registration.
2. Select **Add business**. Enter the name, permanent slug, category, branding, monthly AI allowance, and active state.
3. In Google Business Profile, use **Ask for reviews** and copy the official HTTPS review link. ReviewScan accepts Google-owned hosts only.
4. Save, open the public URL, and test ratings 1 through 5. Every rating must show the same tags/review/Google path.
5. Open the business QR screen. Download SVG for scalable artwork, PNG for common layouts, or the 54 × 86 mm card PDF. Print at 100% with no “fit to page”.
6. Scan the printed card on both iPhone and Android. Confirm it opens `PUBLIC_BASE_URL/r/<slug>`, not Google directly.
7. Generate a draft using genuine details, edit it, test Copy & Open Google, and verify the independent Google action.
8. Later changes to the Google URL or branding do not require a new QR. The slug cannot change after creation.

Set a business inactive for a temporary pause. Archiving removes it from normal operator lists and disables the public route while retaining D1 records. Restore by clearing `archived_at` and choosing an active state directly in D1 until a restore UI is added.

For NFC, program the same `https://YOUR_DOMAIN/r/BUSINESS_SLUG` URL into an NDEF URI record. Lock the tag only after testing it.
