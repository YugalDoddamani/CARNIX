# CARNIX — Dental Laboratory Operations Workspace

CARNIX is a small, browser-based operations workspace for **Creation Lab**, a dental laboratory. It replaces a shared spreadsheet and paper notebook for tracking case intake, billable stages, invoices, expenses, financial summaries, inventory, and lab settings.

- **Production URL:** [carnix.pages.dev](https://carnix.pages.dev)
- **Application type:** static HTML/CSS/JavaScript ES modules; no framework, bundler, or build step
- **Intended audience:** a small, authenticated lab team—not an anonymous public service
- **Primary data service:** Supabase Auth, PostgreSQL, Storage, and Row Level Security (RLS)
- **Hosting:** Cloudflare Pages

> **Data and safety:** This repository contains both a historical bootstrap schema and the application source, but it is not currently a complete, reproducible database migration history. Do not run the tracked SQL against the live project as a setup shortcut. Read the Phase 1 reconciliation and migration safeguards below first.

## Current status

The brand, install experience, and responsive dashboard updates have been merged to `main`. Phase 1 has started with an authorized, read-only audit of the live CARNIX project and schema. The inspection did not read application/customer rows or change the database.

- **Phase 0 audit:** [`docs/phase-0-read-only-audit.md`](docs/phase-0-read-only-audit.md)
- **Phase 1 live schema reconciliation:** [`docs/phase-1-live-schema-reconciliation.md`](docs/phase-1-live-schema-reconciliation.md)
- **Current Phase 1 gate:** recover/reconcile the live migration history, identify the Production/Preview and staging targets, and verify a restorable backup before proposing a migration.
- **No migration is approved or prepared for production.** Any production change requires a reviewed migration, explicit approval, verified backup, successful staging test, and post-deployment checks.

## Product areas

The authenticated workspace is routed with URL hashes from `app.html`:

| Route | Screen | Main purpose | UI access |
|---|---|---|---|
| `#/` | Dashboard | Operational totals, recent case volume, due-soon and overdue work | Admin and technician |
| `#/cases` | Cases | Search/filter the case list and inspect case details | Admin and technician |
| `#/cases/new` | New case | Register a case and add one or more priced stages | Admin and technician |
| `#/billing` | Invoices | Build doctor/date-range invoices, export PDFs, and record payment | Admin only in the route guard |
| `#/expenses` | Expenses | Record and review operating costs | Admin only in the route guard |
| `#/pl` | Financial reports | View yearly/monthly income and expense summaries | Admin only in the route guard |
| `#/inventory` | Inventory | Review stock and adjust quantities | Admin and technician |
| `#/price-list` | Price list | Maintain the catalog used when pricing new stages | Admin only in the route guard |
| `#/control-panel` | Control panel | Manage lab settings, branding assets, users, and operational stats | Admin only in the route guard |

The authenticated application is separate from the public login page at `/` and the app shell at `/app.html`. `interface-preview.html` is a design preview, not a production workflow.

### Case and billing model

A case may have multiple `case_stages`. Each stage stores its case type, label, quantity, unit price, and amount. The price is copied when the stage is entered, so later price-list changes should not silently reprice completed work. Invoices store their own invoice items and financial snapshots. Preserve these historical values when changing the case model.

The current live schema still uses free-text doctor names on cases and invoices. It does not yet have a doctor/clinic directory, a stable human-readable case reference, a technician assignment, a priority field, or a case-event history table. These are Phase 1 design/migration work—not existing capabilities.

Current case workflow values are constrained in the live database to `in-queue`, `delivered`, and `complete`. The live database does not accept `received` under the current status constraint. A proposed workflow must map existing records explicitly and retain their prior meaning. Do not assume the UI alone can enforce a safe transition.

### Case audit data: what is recorded today

- **When a case is created:** `cases.created_at` is a `timestamptz` with a database `now()` default. The current create form omits the timestamp, so PostgreSQL normally records the date and time automatically.
- **Who created a case:** `cases.created_by` exists as a nullable user reference, but the create form does not populate it and no insert trigger fills it. The creator is **not reliably recorded today**.
- **Later edits:** `updated_at` is refreshed by a trigger, but there is no `updated_by` field or event log to show who changed what and when.
- **Dispatch/delivery:** there are no dispatch tables or dispatch events. The `delivered_at` field is a date only; “Mark delivered” records the date, not the person who dispatched it, dispatch time, courier/handover, proof of delivery, or a full dispatch record.

The Phase 1 plan includes reliable created/updated actor fields and chronological case events (actor, timestamp, and optional note). Dispatch records, dispatch items, handover person/time, delivery method, and dispatch outcome belong to the later Phase 2 logistics work. These are planned requirements, not data the app currently collects. See the [live schema reconciliation](docs/phase-1-live-schema-reconciliation.md).

### Billing behavior and historical records

The billing screen gathers eligible uninvoiced work for a doctor and date range, creates an invoice with line-item snapshots, assigns an invoice number through the `next_invoice_number` database function, and provides a PDF export. Invoice records include an optional unique invoice number, status, total, generated/paid timestamps, and invoice items. The live relationship from cases to invoices uses `ON DELETE SET NULL`; invoice items reference invoices with `ON DELETE CASCADE`.

Treat invoice records, invoice items, case-stage prices, and operational history as durable business records. Do not delete/recreate them as a shortcut for a case-workflow migration. Test any legacy mapping and invoice association changes on staging with backups before production approval.

## Access control and security status

CARNIX uses two application roles:

- **`admin`** — intended to manage finance, settings, users, and the price list, as well as normal lab work.
- **`tech`** — intended to work with cases and inventory without admin-only finance/settings actions.

The router hides admin-only screens for technician accounts, but **UI hiding is not an authorization boundary**. Supabase RLS and server-side checks must enforce access. The latest catalog-only audit confirmed RLS is enabled on all nine public application tables, and also found a policy gap: any authenticated user can update cases, and any authenticated user can insert, update, or delete case stages. This means the live RLS policy set does not yet fully implement the intended technician/admin separation. No account-based API tests were performed as part of that read-only audit.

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
  css/                           Tokens, app/auth layouts, refinements, skeletons, PWA styles
  js/
    app.js                       Auth guard, hash router, role-based route gating
    supabase.js                  Client setup from injected runtime config
    pwa.js                       Install UI and service-worker registration
    pdf-helpers.js               PDF asset/settings helpers
    pages/                       Dashboard, cases, billing, expenses, P&L,
                                 inventory, price list, control panel
sql/
  001_schema.sql                 Historical initial schema and initial RLS/triggers
  002_seed_price_list.sql        Initial price-list seed data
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

`sql/001_schema.sql` and `sql/002_seed_price_list.sql` are **not** a complete representation of the current live database. The live project has additional objects and changes that are not tracked in this repository. In particular, its `cases`/`case_stages` design and status constraint differ from the initial SQL, and the connector returned no live migration-history entries. Do not apply either file to an existing project or replay guessed migrations.

For a new isolated development database, first review the SQL and current docs, use only test data, and confirm that the intended initial schema matches the code. For any existing environment, recover and reconcile the trusted migration history and schema first. The database setup process is currently a known documentation/reproducibility gap.

## Phase 1 — Case management foundation

**Goal:** Make each case a reliable, traceable record with a stable reference, clear current workflow state, an owner where useful, and preserved history.

### Read-only work completed

The first Phase 1 step is the authorized live-project/catalog inspection documented in [`docs/phase-1-live-schema-reconciliation.md`](docs/phase-1-live-schema-reconciliation.md). It confirmed the live project identity, application tables, key columns/constraints, selected RLS policies, triggers, auth signup role behavior, and the public branding bucket. It did not read business rows or alter the project.

### Still to do before a migration proposal

1. Recover and reconcile trusted definitions of the live changes commonly referred to in project notes as migrations 003–009. The live migration listing was empty and the expected migration ledger relation was absent.
2. Confirm which Supabase project is Production and which is Preview, identify a staging environment, and verify current database/Storage backups plus a tested restore path.
3. Design additive, backward-compatible changes for a stable case reference, doctor/clinic relation, priority/assignment fields, validated workflow state, and chronological case event history.
4. Define explicit allowed transitions, hold/reopen/cancel reasons, and mapping of existing status values. Keep payment state separate from production status; derive overdue from promised delivery date.
5. Keep case-stage and invoice snapshots intact. Plan legacy backfills without dropping, rewriting, or orphaning cases, invoices, or payment history.
6. Address the identified case/case-stage RLS permissions and validate them with admin and technician test accounts on staging.
7. Only after review, test the migration and data mapping on staging. Production work requires explicit approval and the required safeguards.

The dedicated Case Workspace, doctor directory, stable case reference, and structured workflow are not yet implemented. Dispatch/QC, public customer links, and payment-gateway work are later roadmap scope and should not be added ahead of reliable case/history data.

## Phase 2 — Production, quality control, and logistics

Phase 2 has started with a design/read-only foundation in [`docs/phase-2-production-qc-logistics-plan.md`](docs/phase-2-production-qc-logistics-plan.md). The live schema has no production-task, QC, remake, dispatch, dispatch-item, or case-event tables, and the current case-status constraint cannot represent QC clearance or dispatch. Phase 2 implementation must wait for the Phase 1 workflow/history foundation, trusted migration reconciliation, staging, and backup/restore verification. Initial scope is manual dispatch tracking; do not claim courier tracking without a verified provider integration.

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

- **Migration reproducibility:** the tracked SQL is incomplete and does not match the verified live schema; migration history must be recovered before schema work.
- **Backup/staging proof:** no recent backup, restore test, staging project, or production/Preview mapping was verified in the read-only audit.
- **Case authorization:** authenticated users can currently update cases and all authenticated users can edit/delete case stages under observed RLS policies. Stage-test and correct before relying on role separation.
- **Case foundation:** no stable case code, doctor directory, assignment field, workflow event table, or Phase 1 Case Workspace yet.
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