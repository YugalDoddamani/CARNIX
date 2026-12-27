# CARNIX — Dental Laboratory Operations Workspace

CARNIX is a small, browser-based operations workspace for **Creation Lab**, a dental laboratory. It replaces a shared spreadsheet and paper notebook for tracking case intake, billable stages, invoices, expenses, financial summaries, inventory, and lab settings.

- **Production URL:** [carnix.pages.dev](https://carnix.pages.dev)
- **Application type:** static HTML/CSS/JavaScript ES modules; no framework, bundler, or build step
- **Intended audience:** a small, authenticated lab team—not an anonymous public service
- **Primary data service:** Supabase Auth, PostgreSQL, Storage, and Row Level Security (RLS)
- **Hosting:** Cloudflare Pages

> **Data and safety:** This repository contains a historical bootstrap schema, application code, and the seven Phase 2 migrations applied to CARNIX Supabase `main` on 2026-12-12. It is still not a complete reconstruction of the database's older migration history. Do not replay the bootstrap SQL against an existing project. Read the reconciliation notes before making further schema changes.

## Current status

A read-only audit first established the live CARNIX schema. With the user's explicit direction to proceed on CARNIX `main`, an additive Phase 2 database foundation and transactional workflow RPCs were then applied directly to that branch. Existing rows were not mapped, rewritten, or deleted. The connected Supabase account showed no separate CARNIX staging branch, and no backup/restore test or separate admin/technician account test was performed.

- **Phase 0 audit:** [`docs/phase-0-read-only-audit.md`](docs/phase-0-read-only-audit.md)
- **Phase 1 live schema reconciliation:** [`docs/phase-1-live-schema-reconciliation.md`](docs/phase-1-live-schema-reconciliation.md)
- **Phase 2 design and live migration record:** [`docs/phase-2-production-qc-logistics-plan.md`](docs/phase-2-production-qc-logistics-plan.md)
- **Phase-wise roadmap:** [`docs/phase-wise-implementation-roadmap.md`](docs/phase-wise-implementation-roadmap.md)
- **Phase 3 billing/payments:** [`docs/phase-3-billing-payments-plan.md`](docs/phase-3-billing-payments-plan.md). Atomic invoice creation, the append-only manual payment/refund ledger, voiding, and token-scoped public invoice links are implemented and applied to Supabase `main` (PR #56). The product decision is direct cash/bank receipt recording only; no payment provider is in scope for now. Real-account browser/API verification remains outstanding.
- **Important:** the new migration entries establish a history for these seven Phase 2 changes only. The older live schema/migration provenance is still incomplete; no one should treat `001_schema.sql` and `002_seed_price_list.sql` as a complete production setup.

## Update 2026-12-27 — money, case writes, archive, dead ends

Five fixes from the audit are implemented in this branch. Full detail is in [`FIX-NOTES.md`](FIX-NOTES.md); the short version:

- **Money now comes from one place.** `assets/js/finance.js` reads `invoices`, the append-only `payments` ledger and the existing `invoice_payment_summaries` RPC. Financial Reports shows *Collected* (real receipts) instead of the case-level `payment_status` flag, which the database refuses to set on new cases and which nothing ever cleared. The Dashboard's "Unpaid" tile is replaced by *Outstanding* (money owed on invoices). The retired flag is no longer read anywhere; it remains in the schema for old rows.
- **Case writes are atomic.** `create_case_with_stages(jsonb, jsonb)` and `update_case_with_stages(uuid, jsonb, jsonb)` create or edit a case and its priced stages in one transaction. Editing no longer deletes the saved stages first.
- **Cases are archived, not deleted.** `archive_case(uuid, text)` / `restore_case(uuid)` plus a soft `cases.archived_at`. Archived cases leave the Cases list, the Dashboard totals and invoice matching, and are reachable through the new "Archived" filter. Hard delete is gone from the UI because the schema refuses it once any history exists.
- **Dead ends removed.** "Return to production" for a case held in Quality check, "Could not deliver" (with a reason) for delivery agents, and a real "Forgot your password?" flow (`/reset-password.html`).
- **The technician's My Work card shows the arch and tooth numbers** (the data was already in `get_my_production_work()`; the card simply never printed it).

**Status: applied to the CARNIX Supabase project on 2026-12-27, together with the pending `sql/20261220160000_lab_stock_issues_and_delivery_day_trays.sql` from PR #74.** Verified afterwards: the archive columns and four RPCs exist, `delivery_stops` accepts `failed` with `delivery_note`, `dispatch_trays.day_of_month` is populated for all 31 trays, and `inventory_lab_issues` exists.

| File | What it adds |
|---|---|
| `sql/20261227090000_case_write_rpcs_and_archive.sql` | atomic case create/update, `archived_at`, archive/restore |
| `sql/20261227091000_delivery_failure_and_stop_outcomes.sql` | `delivery_stops.delivery_status = 'failed'`, `delivery_note`, `fail_delivery_stop()`, failed-aware `complete_delivery_run()` |

Both are forward-only `BEGIN; … COMMIT;` files. On a database without them the app degrades deliberately: the pages detect the missing functions and either fall back to the previous write path (case create/edit) or explain that the database update is needed (archive, failed delivery). The `archived_at`-dependent filters switch themselves off via `assets/js/db-capabilities.js`.

Password reset is wired up: `site_url` is `https://carnix.pages.dev`, the redirect allow-list is `https://carnix.pages.dev/**,http://localhost:3000/**`, and public sign-up is now disabled (every new sign-up previously received the `tech` role via `handle_new_user`, and there is no admin UI to remove one). Add any other deployment origin to that allow-list before using reset links from it.

## Product areas

The authenticated workspace is routed with URL hashes from `app.html`:

| Route | Screen | Main purpose | UI access |
|---|---|---|---|
| `#/` | Dashboard | Operational totals, recent case volume, due-soon and overdue work, outstanding money (management only) | Admin and technician |
| `#/cases` | Cases | Search/filter the case list and inspect case details | Admin and technician |
| `#/cases/new` | New case | Register a case and add one or more priced stages | Admin and technician |
| `#/production` | Production & dispatch | Manage production tasks, submit QC, and create/track manual dispatch runs | Admin and technician |
| `#/billing` | Invoices | Build doctor/date-range invoices, export PDFs, and record payment | Admin only in the route guard |
| `#/expenses` | Expenses | Record and review operating costs | Admin only in the route guard |
| `#/pl` | Financial reports | View yearly/monthly income and expense summaries | Admin only in the route guard |
| `#/inventory` | Inventory | Review stock and adjust quantities | Admin and technician |
| `#/price-list` | Price list | Maintain the catalog used when pricing new stages | Admin only in the route guard |
| `#/control-panel` | Control panel | Manage lab settings, branding assets, users, and operational stats | Admin only in the route guard |
| `#/data-tools` | Import & export | Preview CSV/JSON imports and download authorized data snapshots | Admin route guard + database RPC checks |
| `#/activity-log` | Activity log | Review recent creates, edits, and deletes with actor and field details | Admin only; admin-only database RLS |

The authenticated application is separate from the public login page at `/` and the app shell at `/app.html`. `interface-preview.html` is a design preview, not a production workflow.

### Import and export

The admin Data Tools screen exports CSV per table or a JSON snapshot across cases, case stages, inventory, expenses, price list, production tasks, QC reviews, dispatches, dispatch items, and case activity. Invoice tables and case payment/invoice-link fields are excluded. CSV/JSON imports are previewed, validated, and sent as one database transaction; matching record IDs are upserted, absent IDs receive new UUIDs, and records missing from a file are never deleted. Case workflow/payment state, task status/assignment/timestamps, QC reviews, dispatch history, and case-event history are protected from import. Related case references are checked before apply and enforced by PostgreSQL constraints.

The database RPC migration is `sql/20261212184000_admin_data_transfer.sql`. It is committed as source in this branch, **not yet applied to the connected Supabase project**. The screen and database RPC both check the admin role; until that migration is applied, import and export endpoints are unavailable and fail closed. Validate against a staging project and actual admin/technician accounts before production rollout.

### Expense-to-inventory purchases

The Expenses form can record a consumables/materials purchase and receive its quantity into an existing or newly created inventory item through an admin-checked database RPC. Expense entries support a right-click context menu on desktop and a press-and-hold action sheet on touch screens. Fuel & Transport stays an operating expense; equipment/assets are excluded from stock receipts. Stock changes are tracked in an admin-readable, exportable, non-importable inventory movement ledger. Receipt-linked expenses can be edited through a dedicated RPC that keeps the receipt quantity and item fixed while recalculating unit cost when the amount changes. Deleting a linked receipt reverses only its received quantity and retains the inventory item and purchase/reversal history; deletion is blocked if on-hand stock is insufficient to reverse safely. Stock corrections should use inventory adjustments. The migrations `sql/20261212190000_inventory_purchase_receipts.sql` and `sql/20261212200000_inventory_purchase_details.sql` are deployed to the CARNIX Supabase main database. The follow-up migrations `sql/20261212210000_edit_material_purchase_expenses.sql` and `sql/20261212220000_expense_context_actions.sql` enable receipt-linked edit/delete and remain pending deployment.

### Case and billing model

A case may have multiple `case_stages`. Each stage stores its case type, label, quantity, unit price, and amount. The price is copied when the stage is entered, so later price-list changes should not silently reprice completed work. Invoices store their own invoice items and financial snapshots. Preserve these historical values when changing the case model.

The live schema still uses free-text doctor names on cases and invoices. It does not yet have a doctor/clinic directory, a stable human-readable case reference, a technician assignment field on cases, or a priority field. A case-event table now exists, but it records only actions after the Phase 2 migration; no earlier case history was invented or backfilled.

The status constraint now accepts `in-queue`, `received`, `in-production`, `quality-check`, `ready-for-dispatch`, `dispatched`, `delivered`, `delivery-failed`, `returned`, and `complete`. Existing case statuses were left unchanged. New workflow transitions are checked in the database and surfaced on the Production & dispatch screen; direct queued-to-delivered shortcuts are rejected.

### Admin activity log

The proposed `#/activity-log` screen shows recent create/update/delete events with the server timestamp, actor, record type and ID, and expandable before/after field values. The database migration `sql/20261212230000_activity_audit_log.sql` installs row-level audit triggers across the core operational and finance tables and makes the history read-only to admins. Settings snapshots are redacted while field names remain visible. History begins only after this migration is deployed; it is not backfilled, and login/logout activity and file-storage changes are not included. The page displays the latest 500 events and supports actor, table, operation, date, and field filters. The migration is source-only until reviewed and deployed.

### Case audit data: what is recorded today

- **When a case is created:** `cases.created_at` is a `timestamptz` with a database `now()` default. The current create form omits the timestamp, so PostgreSQL normally records the date and time automatically.
- **Who created a case:** `cases.created_by` exists as a nullable user reference, but the create form does not populate it and no insert trigger fills it. The creator is **not reliably recorded today**.
- **Later edits:** `updated_at` is refreshed by a trigger, but there is no `updated_by` column. Case status and remake-link changes are now appended to `case_events`; edits made before migration have no reconstructed history.
- **Dispatch/delivery:** dedicated `dispatches` and `dispatch_items` tables now store manual multi-case runs, handover details, outcomes, and optional proof-object paths. Existing `cases.delivered_at` is still a date only; older delivery records were not converted into dispatch records.

The new event log captures case creation/status/remake-link events and production-task, QC, and dispatch actions from deployment onward. It does not recreate past actors or timelines. See the [live schema reconciliation](docs/phase-1-live-schema-reconciliation.md) and [Phase 2 migration notes](docs/phase-2-production-qc-logistics-plan.md).

### Billing behavior and historical records

The billing screen gathers eligible uninvoiced work for a doctor and date range, creates an invoice with line-item snapshots, assigns an invoice number through the `next_invoice_number` database function, and provides a PDF export. Invoice records include an optional unique invoice number, status, total, generated/paid timestamps, and invoice items. The live relationship from cases to invoices uses `ON DELETE SET NULL`; invoice items reference invoices with `ON DELETE CASCADE`.

Treat invoice records, invoice items, case-stage prices, and operational history as durable business records. Do not delete/recreate them as a shortcut for a case-workflow migration. Test any legacy mapping and invoice association changes on staging with backups before production approval.

## Access control and security status

CARNIX uses two application roles:

- **`admin`** — intended to manage finance, settings, users, and the price list, as well as normal lab work.
- **`tech`** — intended to work with cases and inventory without admin-only finance/settings actions.

The router hides admin-only screens for technician accounts, but **UI hiding is not an authorization boundary**. Supabase RLS and server-side checks must enforce access. RLS is enabled on the five new Phase 2 tables. Their grants are narrowed: case events are read-only; QC reviews are read-only directly and submitted through an RPC; dispatch creation and lifecycle changes use RPCs while dispatch records/items are read-only directly; production tasks allow read/insert/update with admin-only deletion. The existing case/case-stage policy gap remains: authenticated users can update cases and edit/delete case stages. The new `#/data-tools` route calls dedicated `SECURITY DEFINER` RPCs that independently verify `public.users.role = 'admin'`; the matching migration is in this branch but has **not** been applied to Supabase. Until it is applied, those RPCs do not exist and import/export will fail closed. The local database-RPC smoke test uses a synthetic JWT claim; separate real admin and technician accounts have not been tested.

Other observed controls include admin-gated writes for finance, settings, price-list, inventory, and branding objects; authenticated case reads/inserts; and a public read policy for the public `branding` bucket. New user profiles are created by an auth trigger with the `tech` role; user-submitted metadata is not used to assign an admin role.

Security rules for all contributions:

1. Keep service-role keys and other privileged secrets out of browser code, HTML, public files, and Git.
2. The Supabase publishable/legacy `anon` key is designed to be visible in browser requests; it is not a substitute for RLS.
3. Enforce permissions with database RLS and trusted server-side authorization, not only route visibility or disabled controls.
4. Do not loosen a policy to make a UI flow work. Test admin and technician behavior directly against a non-production/staging project.
5. Treat patient references and operational data as sensitive. Do not put production data in fixtures, screenshots, commits, or issue descriptions.

## Phone installation and offline behavior

CARNIX can be added to a phone home screen from the login page or authenticated workspace:

- **Android/Chrome:** use the in-app **Install** action and accept the browser prompt when offered.
- **iPhone/iPad:** open the site in Safari, choose **Share → Add to Home Screen → Add**.

The manifest starts the installed app at `/app.html`. The logo uses the supplied white mark (`assets/logo.webp`), with a dark derivative for invoices and deep-blue app icons. The app adapts the sidebar mark to the light/dark theme.

The service worker in `sw.js` exists for installation/app-shell lifecycle support only. It deliberately does **not** cache authenticated HTML, Supabase requests, or business data. Sign-in and database workflows require a network connection; this is not an offline-first application.

Screenshots in [`snapshots/`](snapshots/) are local browser previews made with fictional fixtures. They are design/QA artifacts only, not screenshots of production records.

## Technology and request flow

- **HTML/CSS/JavaScript:** native ES modules; the dashboard/router and each product screen live in `assets/js/`.
- **Supabase JavaScript client:** `@supabase/supabase-js@2.58.0`, loaded from `esm.sh`.
- **Charts:** Chart.js 4.4.1 from jsDelivr.
- **PDF output:** jsPDF 2.5.1 and jsPDF-AutoTable 3.8.2 from jsDelivr.
- **Hosting:** Cloudflare Pages serves the static repository. `functions/_middleware.js` injects the Supabase URL and publishable key into HTML responses from Cloudflare environment variables.
- **Security headers:** `/_headers` configures CSP, frame, content-type, referrer, and permissions headers. The current CSP allows inline script/style use; this is a known hardening opportunity, not a security certification.

The browser talks to Supabase directly with the public client key and the signed-in user's session. Authorization therefore depends on correct RLS. No service-role key should ever be added to a frontend environment variable or injected into HTML.

## Repository map

```text
index.html                       Login page
app.html                         Authenticated application shell
interface-preview.html           Non-production design preview
manifest.webmanifest             PWA metadata and install icons
sw.js                            Installation support; no business-data cache
_headers                         Cloudflare response/security headers
_redirects                       Cloudflare URL behavior
functions/_middleware.js         Runtime injection of Supabase public config
assets/
  logo.webp                      Supplied shared white dental-lab mark
  dental-crown-chrome.png        Polished chrome molar art near the New case action
  dental-crown.webp              Original ceramic crown illustration retained as an asset
  icons/                         PWA icons and dark invoice mark
  BILL LOGO.webp                 Legacy logo asset; current invoice PDF uses icons/
  PAYQR.webp                     Local QR asset; configured/storage fallback must be verified
  css/                           Tokens, app/auth layouts, refinements, skeletons, PWA, and Phase 2 styles
  js/
    app.js                       Auth guard, hash router, role-based route gating
    data-transfer.js             CSV/JSON parsing, export schemas, and import validation
    supabase.js                  Client setup from injected runtime config
    pwa.js                       Install UI and service-worker registration
    pdf-helpers.js               PDF asset/settings helpers
    pages/                       Dashboard, cases, production, billing, expenses,
                                 P&L, inventory, price list, control panel, data tools
sql/
  001_schema.sql                 Historical initial schema and initial RLS/triggers
  002_seed_price_list.sql        Initial price-list seed data
  20261212181348_phase2_operational_foundation.sql
                                  Applied Phase 2 workflow/QC/dispatch foundation
  20261212181508_phase2_privilege_tightening.sql
                                  Applied least-privilege grants for Phase 2 tables
  20261212181815_phase2_workflow_rpcs.sql
                                  Atomic QC submission and multi-case dispatch creation
  20261212182115_phase2_state_guardrails.sql
                                  Task and delivery-item transition guardrails
  20261212182413_phase2_dispatch_workflow.sql
                                  Atomic dispatch and case outcome synchronization
  20261212183021_phase2_dispatch_legacy_guard.sql
                                  Require itemized dispatch evidence for new delivery transitions
  20261212183055_phase2_returned_case_transition.sql
                                  Allow returned dispatches to set case outcomes atomically
  20261212184000_admin_data_transfer.sql
                                  Pending migration: admin-only paged exports and atomic allow-listed imports
lab-tour/                         Standalone interactive lab-tour experience and tooling
study-desk-ui-refresh/            Separate study/learning microsite and design work
snapshots/                        Local fictional-fixture UI screenshots
docs/
  phase-0-read-only-audit.md      Repository baseline audit
  phase-1-live-schema-reconciliation.md
                                  Authorized read-only live catalog findings
```

The `lab-tour/` and `study-desk-ui-refresh/` directories are supplemental static experiences, not routes in the authenticated CARNIX application. Their own readmes document their tools and content.

## Configuration and deployment

### Cloudflare Pages

For the authenticated application to connect to Supabase, configure these variables in Cloudflare Pages for the appropriate environment:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`

Set them for **Production** and **Preview** as appropriate. The middleware injects these values into HTML at request time; the project intentionally does not use a browser-side hard-coded fallback. Never use a service-role key here. Local static serving without the Cloudflare middleware will not automatically inject the runtime config.

The site is served from the repository root. There is no build command or generated output directory for the main app. Merges/pushes to the deployment branch can trigger a Pages deployment; verify the configured branch and environment before relying on a deployment.

### Database setup warning

`sql/001_schema.sql` and `sql/002_seed_price_list.sql` remain **historical bootstrap files**, not a complete representation of the current live database. Five Phase 2 migrations are now recorded in Supabase and mirrored in `sql/`, but the older live changes are still not reconstructed. Do not apply the bootstrap files to CARNIX `main` or replay guessed older migrations.

For a new isolated development database, first review all SQL and confirm the intended schema matches the code. For further changes to an existing environment, preserve the new migration entries and continue reconciling the older schema history. Database reproducibility remains incomplete.

## Phase 1 — Case management foundation

**Goal:** Make each case a reliable, traceable record with a stable reference, clear current workflow state, an owner where useful, and preserved history.

### Read-only work completed

The first Phase 1 step is the authorized live-project/catalog inspection documented in [`docs/phase-1-live-schema-reconciliation.md`](docs/phase-1-live-schema-reconciliation.md). It confirmed the live project identity, application tables, key columns/constraints, selected RLS policies, triggers, auth signup role behavior, and the public branding bucket. It did not read business rows or alter the project.

### Remaining Phase 1 work

1. Recover and reconcile trusted definitions of the older live changes commonly referred to in project notes as migrations 003–009. The initial live migration listing was empty; the seven new Phase 2 migrations now create a starting point for future recorded changes but do not reconstruct the past.
2. Confirm Production/Preview mapping and establish a tested backup/restore path. No separate staging branch was visible when inspected; the Phase 2 foundation was applied directly to `main` at the user's direction.
3. Add the stable human-readable case reference, doctor/clinic relation, priority, and case assignment model.
4. Complete and review allowed workflow transitions, including any hold/reopen/cancel rules. Existing statuses were retained and not retrospectively mapped.
5. Keep case-stage and invoice snapshots intact. Define any legacy backfill only from verified records.
6. Test the new and existing RLS policies with actual admin and technician accounts. Existing case/case-stage write policies are still broader than the intended role model.

The dedicated Case Workspace, doctor directory, stable case reference, and complete role model remain unimplemented. The new Phase 2 schema is connected to an initial `#/production` screen; real-account/browser testing and remaining workflow refinements are still needed.

## Phase 2 — Production, quality control, and logistics

Phase 2's additive database foundation is applied to CARNIX Supabase `main` and documented in [`docs/phase-2-production-qc-logistics-plan.md`](docs/phase-2-production-qc-logistics-plan.md). It adds production tasks, immutable QC review snapshots, remake links, multi-case dispatch records, case event history, RLS, transactional RPCs, and database workflow guards. The new `#/production` screen is wired to the core task/QC/dispatch operations; account-based/browser verification remains outstanding. Existing rows were not rewritten. Scope remains manual dispatch only; do not claim courier tracking without a verified provider integration.

## Development and verification

The main application has no package manifest, build pipeline, or standard automated unit-test suite. Use a static HTTP server or Cloudflare Pages preview; ES modules should not be tested by opening the files as `file://` URLs. If working on the separate `lab-tour/` tools, follow [`lab-tour/README.md`](lab-tour/README.md) for its own commands and dependencies.

For a focused source change:

1. Keep the change small and preserve existing invoice, case, and audit/history semantics.
2. Run `git diff --check` to detect whitespace errors.
3. Run syntax checks on changed JavaScript modules (for example, `node --check assets/js/app.js`).
4. Browser-test the affected route at a desktop width and narrow phone widths using fictional fixtures. Check console/network errors, keyboard/touch operation, and horizontal overflow.
5. For database/RLS changes, use staging and separate test accounts; do not infer security correctness from the UI.
6. Review the final diff and deployment environment before merging.

Dashboard mobile layout and app installation flows have previously been checked locally with fictional data at phone-sized widths. Those checks are not a substitute for tests on live customer records or an authorization audit.

## Known gaps and follow-up

- **Migration reproducibility:** seven Phase 2 changes are now recorded, but older live SQL/migration history remains incomplete. Recover it before further schema changes.
- **Backup/staging proof:** no recent backup, restore test, staging project, or production/Preview mapping was verified in the read-only audit; Phase 2 was applied directly to CARNIX `main` at the user's direction.
- **Case authorization:** authenticated users can currently update cases and all authenticated users can edit/delete case stages under observed RLS policies. Test with real admin/technician accounts and correct before relying on role separation.
- **Case foundation:** no stable case code, doctor directory, assignment field, or Phase 1 Case Workspace yet. A new event log now captures only post-migration workflow/operational events.
- **Case-stage edit atomicity:** the current editor writes the case header, deletes stage rows, and inserts replacements in separate requests. A failure can leave a partial edit; a reviewed database-side transaction/RPC is needed before broad stage-edit workflows are considered reliable. The current UI now preserves stored unit prices by default, but that does not make the save atomic.
- **UPI QR fallback:** PDF helper configuration points to `/assets/upi-qr.webp`, while the repository contains `assets/PAYQR.webp`. Verify the configured Storage URL/public QR and correct fallback behavior before relying on the local asset.
- **CSS cleanup:** `assets/css/app.css` and related refinements contain iterative layout rules that could benefit from a careful, regression-tested dedupe pass.
- **Touch ergonomics:** review small controls and date picker behavior on iOS/Android; changes must preserve phone workflows.
- **Pagination:** cases, expenses, and other views use fixed query limits; larger histories need tested pagination rather than silently incomplete lists.
- **Historical import:** the planned 586-row legacy `BILL IO` import has not started. It should have a separate reversible import plan and validation.
- **Security header hardening:** CSP currently allows inline JavaScript/CSS. Evaluate a nonce/hash strategy without breaking the static app or CDN dependencies.
- **Offline support:** intentionally not implemented for authenticated operations; do not imply that installed PWA screens work offline.

## License and use

No open-source license is currently declared. Unless a license is added, do not assume the repository is licensed for redistribution or reuse. This application is an operational tool, not a clinical decision-support system, patient record system, or substitute for laboratory procedures.