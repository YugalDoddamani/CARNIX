# CARNIX Phase 0 — Read-only baseline audit

**Status:** Phase 0 static/repository audit complete. Authorized Phase 1 read-only live verification was completed on 2026-12-12; see [`phase-1-live-schema-reconciliation.md`](phase-1-live-schema-reconciliation.md).
**Audited:** 2026-12-12
**Repository baseline:** `main` at `604471317f5d4f182ae947c9bae0fd34adce432d` (current working branch is clean at that baseline before this report).

> This report records observations, not a production security certification. No database SQL was executed, no Supabase rows or customer records were read, and no database, storage, auth, or deployment settings were changed.

## Executive summary

CARNIX remains a small, no-build HTML/CSS/JavaScript ES-module application served by Cloudflare Pages, with Supabase providing Auth, Postgres, Storage, and RLS. The codebase is understandable and can be extended incrementally. The main Phase 0 blocker is that the live database cannot currently be matched to the repository or inspected through the connected Supabase account.

The repository tracks only `sql/001_schema.sql` and `sql/002_seed_price_list.sql`, while the README says migrations 003–009 are live and the application already depends on objects absent from those tracked files. Reconstructing those migrations from guesses would be unsafe. First restore authorized read access to the correct CARNIX Supabase project, then compare its live schema and migration history with source control.

## Confirmed repository baseline

- The checked-out `main` baseline is `604471317f5d4f182ae947c9bae0fd34adce432d`; the working tree was clean before writing this report.
- README identifies the production URL as `https://carnix.pages.dev`. The current deployed commit and production health were not independently verified.
- Runtime Supabase configuration comes from Cloudflare Pages environment variables, injected into HTML by `functions/_middleware.js`; `assets/js/supabase.js` has no hard-coded fallback.
- The browser client uses a publishable key. It is intended to be public; protection depends on correct database RLS and server-side authorization, not secrecy of that key.
- The project has no package/build manifest. It is plain HTML/CSS/JavaScript ES modules.
- Tracked migrations are only `sql/001_schema.sql` and `sql/002_seed_price_list.sql`.
- Runtime code references these relations/storage/RPC objects: `users`, `price_list`, `cases`, `case_stages`, `expenses`, `inventory`, `invoices`, `invoice_items`, `settings`, the `branding` Storage bucket, `next_invoice_number`, `get_storage_stats`, `get_database_stats`, and `get_activity_stats`. The base SQL does not define `case_stages`, `settings`, the bucket, or those four RPCs.
- The UI gates several routes by role, but UI gating is not an authorization boundary. The base SQL permits any authenticated user to update cases. The base signup trigger copies `role` from user metadata. The README says subsequent live migrations hardened these areas; the live definitions have not yet been verified.
- Case and expense lists have fixed query caps (500 cases, 1,000 expenses); dashboard queries also cap cases, and billing has fixed invoice/doctor query limits. Pagination is not implemented for these views.
- `_headers` sets HTML security headers and a CSP, but permits inline scripts/styles and HTTPS images. This is an audit item for review, not proof of an exploitable issue.
- The tracked `.env.example` claims to contain placeholders, but its configured project reference does not match any CARNIX project visible to the currently connected Supabase account, and its publishable-key field looks non-placeholder. The key was not copied into this report or used. Confirm ownership and replace example values with explicit dummy placeholders if appropriate; rotate only if an actual credential type or exposure requires it.

## Supabase access and verification status

At the time of the initial Phase 0 audit, the connected Supabase account exposed two unrelated projects. No query was sent to those projects. On 2026-12-12, the connection exposed the matching CARNIX project and authorized read-only catalog inspection was completed. Current findings and remaining safeguards are documented in [`phase-1-live-schema-reconciliation.md`](phase-1-live-schema-reconciliation.md).

The production/Preview mapping, staging environment, backup recency and restore readiness remain unverified. No production data rows were read, no SQL was written, and no settings or schema were changed. Do not run migrations until the live migration history is reconciled and the approved backup/staging path is confirmed.

## Findings to resolve, in order

1. **Identify the authoritative environments.** Confirm the production Supabase project, its relationship to Cloudflare Pages Production/Preview, and the staging target. Record project references and deployment commits in a private operational record; do not place secrets in Git.
2. **Capture a verifiable backup/restore point.** Confirm when the last database and Storage backups were made and whether restoration is tested. This report did not create or verify a backup.
3. **Export live metadata read-only.** Obtain tables/columns/constraints/indexes, functions, triggers, policies, migration history, Storage buckets/policies, and Auth signup settings from the identified project.
4. **Reconcile migration history.** Recover the actual definitions of migrations 003–009 from migration history or trusted project records. Compare with live objects and reproduce the current schema on staging. Do not invent or blindly replay applied migrations.
5. **Verify authorization directly.** Check signup role assignment, case update/delete policies, admin-only finance/settings access, Storage access, and the technician/admin behaviors using separate test accounts and direct API tests.
6. **Then address reliability issues.** Fix the invoice logo/QR path mismatch, establish a safe CSS cleanup plan, add error/loading/empty-state coverage, and plan pagination. Keep the 586-row historical import separate and testable.

## Scope boundaries observed

- This was a read-only Phase 0 inventory. No SQL, auth, Storage, Cloudflare settings, production records, or migrations were changed.
- This is not approval to alter the live database. Any migration requires the safeguards in the implementation plan: known-good backup, staging test, reviewed migration, explicit production approval, and post-deploy verification.
- Figma design work is not part of the database audit. The current Figma connection previously denied team-folder access and exposed no file-creation operation; resolve that separately before promising a new editable Figma canvas.

## Subsequent UI follow-up (2026-12-12)

After the initial audit, the app/PWA branding was consolidated on the existing transparent white `assets/logo.webp`: it is filtered to dark on light surfaces, left white on dark surfaces, placed on the deep-blue install icon, and used via a dark-tone derivative in invoice PDFs. The invoice logo asset-path issue recorded above is therefore resolved in the current working tree; the UPI QR path still needs its planned configuration check. The mobile Dashboard Recent cases table was also rebuilt as compact responsive rows. These UI-only edits did not change the database or access the live Supabase project.
