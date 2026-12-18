# CARNIX — Phase-wise Implementation Roadmap

> **Purpose:** Turn CARNIX into a dependable, end-to-end operating system for a small dental laboratory. This plan extends the existing application. It is not a rewrite.
>
> **Repository:** https://github.com/YugalDoddamani/CARNIX  
> **Current stack:** Vanilla HTML/CSS/JavaScript (ES modules), Supabase (PostgreSQL, Auth, Storage, RLS), Cloudflare Pages, Chart.js, jsPDF.
>
> **Implementation rule:** Complete and verify one phase before starting the next. Do not combine schema changes, workflow changes and a large visual redesign in one unreviewable release.

---

## 0. Current baseline and important constraints

The repository currently documents these working areas:

- Dashboard
- Cases and case entry
- Billing and PDF invoices
- Expenses
- Profit and loss
- Inventory
- Price list
- Control Panel

The current case page loads cases with `case_stages(*)`, supports search and status filters, opens a case detail/edit flow, and can mark a case delivered or reopen it. The base SQL schema contains a simpler `cases` table with a single status field and an `invoice_id` field. The base schema also contains invoices, invoice items, expenses, inventory, price list and users.

### Known repository issues to resolve first

- [ ] **Recover migrations 003–009.** The README says these migrations were applied to the live Supabase project, but the repository currently tracks only `sql/001_schema.sql` and `sql/002_seed_price_list.sql`. The application already queries `case_stages`, so the tracked schema is not a complete representation of the live database.
- [ ] **Reconcile live schema and source control.** Export or inspect the live schema, functions, triggers, policies, buckets and indexes. Reconstruct the missing migrations in their original order where possible. Do not invent migration contents from memory.
- [ ] **Verify signup security.** The base schema's signup trigger accepts a role from user metadata. The README says the live trigger was hardened in a later migration. Confirm the live trigger and commit the hardened definition.
- [ ] **Verify RLS policies against actual roles.** The base schema permits any authenticated user to update cases. Confirm that technician/admin restrictions are enforced in the live database, not only in navigation or CSS.
- [ ] **Fix invoice asset paths.** The README records a mismatch between the filenames referenced by `billing.js` and the actual logo/QR filenames.
- [ ] **Consolidate CSS.** `assets/css/app.css` has accumulated layout generations and duplicate rules. Establish one source of truth before adding many new screens.
- [ ] **Replace fixed list limits with pagination.** Cases and expenses currently have hard limits and no pagination.
- [ ] **Plan historical import.** The README records an unstarted import of 586 rows from the old `BILL IO` sheet. Preserve this as a separately testable data-migration task.

### Non-negotiable safeguards

1. Take a verified database backup before schema or data migrations.
2. Test migrations against a staging Supabase project before production.
3. Never edit an already-applied migration. Add a new numbered migration.
4. Keep service-role credentials out of browser code.
5. Enforce permissions in PostgreSQL RLS and server-side functions. UI hiding is not authorization.
6. Keep an audit trail for financially or operationally important changes.
7. Do not delete historical invoices, payments, delivery events or case activity to make a screen easier to implement.
8. Make every new workflow usable on a phone, since cases may be updated while working around the lab.

---

# Phase 0 — Repository and database stabilization

**Goal:** Make the current application reproducible, secure and safe to extend.

### 0.1 Audit the deployed application

- [ ] Record the current production deployment URL, branch and commit.
- [ ] Record the Supabase project environment used by production and preview.
- [ ] Export the live database schema, including tables, columns, constraints, indexes, views, functions, triggers and RLS policies.
- [ ] List Supabase Storage buckets and their access policies.
- [ ] Compare the live schema with `sql/001_schema.sql` and `sql/002_seed_price_list.sql`.
- [ ] Identify every table or function referenced by JavaScript but absent from tracked SQL.
- [ ] Identify every live database object that is not represented in source control.

### 0.2 Restore migration history

- [ ] Recover the actual definitions for migrations 003–009 from the live database, SQL editor history, backups or local project records.
- [ ] Recreate the missing migration files in `sql/` using the correct historical order.
- [ ] Add a migration README describing the purpose and dependencies of each migration.
- [ ] Verify that a clean staging database can be built from the tracked SQL in order.
- [ ] Verify that applying the migration set to a schema-equivalent staging database produces the expected final schema.
- [ ] Do not run reconstructed migrations blindly against production. Compare their effects with the existing live database first.

### 0.3 Security and access review

- [ ] Confirm that new signups cannot grant themselves the `admin` role through user metadata.
- [ ] Confirm that only admins can manage users, financial records, price lists and lab settings.
- [ ] Define exactly what technicians can read, create and update.
- [ ] Restrict technician updates to permitted case fields and workflow actions.
- [ ] Confirm that users cannot alter invoice totals, payment records or admin settings through direct API calls.
- [ ] Review Storage policies for branding files, case attachments and invoice documents.
- [ ] Test RLS using separate admin and technician accounts.

### 0.4 Reliability and cleanup

- [ ] Fix the invoice logo and UPI QR filename/path mismatches.
- [ ] Consolidate CSS variables and remove duplicate/conflicting rules.
- [ ] Fix mobile input sizing and touch targets.
- [ ] Pause the login WebGL animation on hidden tabs and respect `prefers-reduced-motion`.
- [ ] Add consistent loading, empty, success and error states.
- [ ] Ensure database errors are surfaced to the user and logged for debugging.
- [ ] Add a small smoke-test checklist for login, routing and each existing module.

### Phase 0 exit criteria

- A fresh staging database can be created from repository migrations.
- The live schema and tracked schema are reconciled.
- Admin and technician permissions have been tested directly against Supabase.
- Existing case creation, editing, delivery and billing still work.
- No production data has been changed without a backup and a tested migration path.

---

# Phase 1 — Core case management and laboratory workflow

**Goal:** Make every case a reliable record with a clear owner, due date, current stage and history.

This phase comes before dispatch, public links or payment gateway work. Those features depend on reliable case and status data.

## 1.1 Establish the case data model

Review the existing `cases` and `case_stages` structures before changing them.

Recommended additions or adjustments, subject to the schema audit:

- [ ] Stable case reference/code that is unique and easy to communicate.
- [ ] Doctor/clinic relationship using a foreign key instead of relying only on `doctor_name` text.
- [ ] Patient reference that avoids collecting unnecessary personal information.
- [ ] Case category and configurable case type.
- [ ] Received date and expected delivery date.
- [ ] Priority: normal or urgent.
- [ ] Special instructions.
- [ ] Assigned technician, where applicable.
- [ ] Current workflow status.
- [ ] Created-by and updated-by references.
- [ ] Created and updated timestamps.

Do not make every possible dental field mandatory. Use conditional fields or case-type templates so a simple appliance does not require fields relevant only to fixed prosthetics.

## 1.2 Introduce a structured case workflow

Use a small, explicit workflow. Suggested starting statuses:

1. `received` — case has arrived and is registered.
2. `in-production` — work has started.
3. `on-hold` — blocked while waiting for clarification, material or another dependency.
4. `quality-check` — production is complete and awaiting inspection.
5. `ready-for-dispatch` — QC passed and the case can be sent out.
6. `dispatched` — case has left the lab.
7. `delivered` — delivery has been confirmed.
8. `cancelled` — case will not proceed.

Keep overdue as a **derived condition**, not a workflow status. An active case becomes overdue when its promised date has passed. Keep payment state separate from production state.

- [ ] Define allowed status transitions.
- [ ] Prevent invalid transitions, such as dispatching a case that has not passed QC.
- [ ] Record each transition in a `case_events` or equivalent history table.
- [ ] Record who changed the status, when it changed and an optional note.
- [ ] Keep a reason when a case is put on hold, reopened or cancelled.
- [ ] Decide how the existing `in-queue`, `received`, `delivered` and `complete` values map to the new workflow.
- [ ] Migrate existing records without losing their current meaning.

## 1.3 Build the Case Workspace

Open a dedicated case detail route/page when a case row is selected. Avoid putting the complete case workflow into a crowded modal.

Suggested layout:

**Header**
- Case reference
- Doctor/clinic
- Patient reference
- Current status
- Priority
- Expected delivery
- Primary next action

**Main content**
- Case details and instructions
- Billable stages and quantities
- Production checklist or tasks
- Attachments
- QC outcome
- Dispatch/delivery information

**Activity panel**
- Received
- Assigned
- Status changes
- Notes
- QC events
- Dispatch events
- Invoice/payment references

- [ ] Make the most common next action obvious.
- [ ] Show the case's complete history in chronological order.
- [ ] Make important fields editable without forcing users to reopen the original creation form.
- [ ] Confirm destructive actions.
- [ ] Keep the page readable on narrow screens.

## 1.4 Case creation improvements

- [ ] Use a doctor selector backed by the doctor directory.
- [ ] Add patient reference and case reference.
- [ ] Add expected delivery date and priority.
- [ ] Allow one case to contain multiple billable stages.
- [ ] Snapshot the applicable price at the time the case is created.
- [ ] Support optional instructions and attachments.
- [ ] Add reusable case templates for frequent case types.
- [ ] Validate required fields based on the selected case type.
- [ ] Preserve the current quick-entry path for simple cases.

## 1.5 Doctor and clinic directory

Create a dedicated doctor/clinic record rather than repeatedly typing doctor names.

- [ ] Doctor name and display name.
- [ ] Clinic name and address.
- [ ] Contact person and phone/email.
- [ ] Preferred communication method.
- [ ] Active/inactive state.
- [ ] Billing preferences or notes, if genuinely needed.
- [ ] Case history.
- [ ] Invoice and payment history.

Avoid storing the same clinic contact information on every case. Cases should reference the doctor/clinic record.

## 1.6 Technician assignment

- [ ] Allow admins to assign or reassign a case.
- [ ] Show assigned work to technicians.
- [ ] Show unassigned cases to admins.
- [ ] Record assignment changes in case history.
- [ ] Add a simple workload view only after assignments are reliable.
- [ ] Keep assignment optional for a one-person workflow.

### Phase 1 exit criteria

- Every case has a stable reference and a clear current status.
- Users can open a case workspace and understand its history.
- Status changes are validated and recorded.
- Doctor information is selected from a directory.
- Existing cases and invoice references remain intact.
- Technicians cannot perform admin-only actions.

---

# Phase 2 — Production, quality control and logistics

**Goal:** Digitize the physical movement of work through the lab and out to the clinic.

## 2.1 Production tasks

Do not overload the case status with every small production step. Use tasks or stage records beneath the case.

- [ ] Define task templates for common case types.
- [ ] Allow tasks to be assigned to a technician.
- [ ] Track task state: pending, in progress, blocked or completed.
- [ ] Record start/completion timestamps where useful.
- [ ] Add task notes and optional attachments.
- [ ] Show the next incomplete task on the Case Workspace.
- [ ] Allow admins to correct task assignment while preserving history.

A case can remain `in-production` while individual tasks move through their own states.

## 2.2 Quality control

- [ ] Add a configurable QC checklist by case type.
- [ ] Record QC result: passed, failed or requires review.
- [ ] Record reviewer and review timestamp.
- [ ] Capture a rejection/remake reason.
- [ ] Prevent a failed QC case from moving to ready-for-dispatch without an authorized override.
- [ ] Record overrides and their reasons.
- [ ] Link remake work to the original case.
- [ ] Track remake reason and whether it is chargeable or non-chargeable.

Do not silently overwrite the original case when a remake is needed. Preserve the relationship and history.

## 2.3 Dispatch management

Create dispatches as separate records. One dispatch may contain several cases for the same clinic or delivery run.

Suggested entities:

- `dispatches` — dispatch reference, date, destination, method, courier/person, tracking reference, notes and status.
- `dispatch_items` — the cases included in that dispatch.
- `case_events` — the case-level event history.

Suggested dispatch statuses:

1. `preparing`
2. `dispatched`
3. `in-transit` (only when the delivery method provides meaningful tracking)
4. `delivered`
5. `delivery-failed`
6. `returned`

- [ ] Create a dispatch from one or more `ready-for-dispatch` cases.
- [ ] Validate that a case is not accidentally included in two active dispatches.
- [ ] Generate a dispatch slip or manifest.
- [ ] Record dispatch date/time and handover person.
- [ ] Record courier or delivery method.
- [ ] Store an external tracking number/URL when available.
- [ ] Record proof of delivery, recipient name or delivery note where appropriate.
- [ ] Allow a failed or returned delivery to be resolved without erasing its history.
- [ ] Update case status and case history consistently when dispatch events occur.

### Logistics scope decision

Start with **manual dispatch tracking**. It is useful even when the lab uses its own staff, local delivery or a courier without an API.

Only add live courier tracking after identifying the courier(s) actually used and confirming that they provide a stable tracking API. Do not build a fake live map or show an estimated location when only a tracking number is available.

## 2.4 Dispatch screens

**Delivery-agent workflow:** New assignments begin in progress automatically; agents can mark each delivery/pickup complete individually or confirm one atomic complete-all action for the route. A separate Start action is intentionally removed.

- [ ] Dispatch queue: cases ready to leave.
- [ ] Create dispatch: select cases and delivery destination.
- [ ] Dispatch detail: included cases and handover details.
- [ ] Active dispatches: dispatched/in-transit.
- [ ] Delivery history: delivered, failed and returned.
- [ ] Case Workspace: show the dispatch linked to that case.

### Phase 2 exit criteria

- Cases cannot be dispatched before the required workflow/QC conditions are met.
- A dispatch can contain multiple cases.
- Every dispatch has a history and a clear outcome.
- Case history reflects dispatch and delivery events.
- Manual delivery tracking works without any courier integration.

---

# Phase 3 — Billing, payments and shareable invoices

**Goal:** Make invoices reliable, shareable and capable of recording real payment events.

This phase depends on stable case references and reliable case-to-invoice relationships.

## 3.1 Make invoice creation atomic

The current README describes invoice creation as a sequence: create invoice, insert invoice items and link cases. These operations must not be allowed to leave a partially-created invoice.

- [x] Move invoice creation into a PostgreSQL function/RPC transaction (`create_invoice_atomic`).
- [x] Validate that selected cases match doctor/date selection and are not already invoiced.
- [x] Snapshot invoice line descriptions, quantities and prices from locked stage rows.
- [x] Link cases and create invoice items in the same transaction.
- [x] Roll back all changes if any step fails.
- [x] Preserve sequential invoice numbering with the database sequence.
- [ ] Add/run adversarial tests for duplicate submissions and concurrent invoice generation against safe test cases.

## 3.2 Separate invoice state from payment transactions

The current schema has invoice `status` values `unpaid` and `paid`, plus a `paid_at` timestamp. This is not sufficient for partial payments, multiple payment attempts or refunds.

Introduce a `payments` table rather than relying on a boolean payment flag on cases.

Suggested payment fields:

- Invoice reference
- Amount
- Currency
- Payment method
- Provider/reference ID, if online
- Status
- Received/confirmed timestamp
- Recorded-by user
- Notes

Suggested invoice states:

- `draft`
- `issued`
- `partially-paid`
- `paid`
- `void`
- `overdue` as a derived display state, not necessarily a stored state

- [x] Preserve existing paid/unpaid invoice rows as legacy state; do not fabricate a method, actor, payment time, or ledger entry. Reconcile existing paid invoices manually later.
- [x] Support manual cash, UPI and bank-transfer entries through a permission-checked RPC.
- [x] Support partial payments with server-validated outstanding balances.
- [x] Keep payment history immutable; corrections use separate refund/reversal events.
- [x] Derive outstanding balance from invoice total minus confirmed payments/refunds.
- [x] Void/cancel eligible invoices with a required reason; never delete financial history and never void invoices with payment events.

## 3.3 Public invoice links

Create a secure, read-only public invoice page.

- [x] Generate a cryptographically random token for each share link.
- [x] Store only a SHA-256 token hash in the database.
- [x] Allow management to revoke or replace a link.
- [x] Support an optional expiry date (limited to one year).
- [x] Expose only the invoice snapshot, payment totals, and configured public lab/payment details.
- [x] Do not expose internal database IDs, patient details, unrelated cases or admin data.
- [x] Add persistent per-link rate limiting plus best-effort Edge per-IP throttling.
- [x] Use a JWT-disabled Supabase Edge Function to validate the token; keep service-role credentials server-side.
- [x] Make the public page responsive and usable on mobile.
- [x] Include invoice number, lab details, line items, total, paid amount and outstanding balance.
- [x] Provide a PDF download.
- [x] Show a clear expired/revoked/paid/void state.
- [ ] Browser/device test with a generated safe test invoice link before real clinic distribution.

A shareable invoice link should not grant access to the whole CARNIX application.

## 3.4 Payment gateway integration

**Current product decision:** do not integrate a payment provider or online checkout for now. The lab receives cash/direct bank payments and staff record them manually in the immutable ledger. If this decision changes later, confirm business-account eligibility, settlement terms, fees, supported methods and webhook support before selecting a provider. Do not hard-code a provider into the invoice data model.

- [n/a] Create provider payment orders (no provider selected by product decision).
- [n/a] Associate a provider order with an invoice.
- [n/a] Validate provider redirect/signature events.
- [n/a] Process provider webhooks idempotently.
- [n/a] Reconcile provider order amount, currency, invoice and transaction reference.
- [n/a] Record provider pending/failed/success/refund events.
- [x] Derive balances from manually recorded, confirmed payment ledger events.
- [x] Record direct cash and bank/UPI receipts through the manual reconciliation path.
- [n/a] Provider success/failure/cancellation/webhook replay tests.

### Phase 3 exit criteria

- [x] Invoice creation is transactional.
- [x] Invoice totals and outstanding balances are derived consistently for manual payments/refunds.
- [x] Partial and manual payments are supported.
- [x] A public invoice link is revocable and reveals only intended information.
- [n/a] Online provider payments are intentionally out of scope by product decision; cash/direct bank payments are recorded through the manual ledger.
- [x] PDF invoices still work and preserve historical line-item values.

The user chose direct cash/bank payment collection without a provider for now; gateway order/webhook work is intentionally out of scope. Remaining Phase 3 release verification includes authorized browser/API, concurrency/refund, and public-link device tests.

---

# Phase 4 — Inventory, expenses and financial reporting

**Goal:** Make stock and financial records useful for day-to-day decisions, not just static lists.

## 4.0 Dispatch workflow and application navigation UI

**Status:** Dispatch-only interface pass implemented; no changes to production UI or dispatch business rules/data access.

- [x] Replace the three-step horizontal accordion with three always-visible task columns: prepare batch, assign agent, and hand over.
- [x] Keep the task columns desktop-first and stack them on narrow screens; keep controls reachable with keyboard/touch and constrain long lists for scrolling.
- [x] Remove the decorative sidebar group label “Case workflow” and top-bar eyebrow “CARNIX / LAB OPERATIONS”; preserve destinations, page title, role access, and useful controls.
- [ ] Verify with authorized-account browser testing on desktop and mobile, including a complete safe dispatch workflow.

## 4.1 Inventory movement history

The current inventory table stores a quantity and minimum quantity. Add a movement ledger so the current stock value can be explained.

Suggested movement types:

- Purchase/stock received
- Manual adjustment
- Consumption
- Wastage
- Return
- Correction

- [ ] Create an `inventory_movements` table.
- [ ] Record item, quantity change, movement type, date, user and optional reference/note.
- [ ] Calculate or transactionally maintain current stock from movements.
- [ ] Prevent negative stock unless an authorized adjustment explicitly permits it.
- [ ] Show movement history per item.
- [ ] Add low-stock and out-of-stock alerts.
- [ ] Add supplier and purchase reference fields if they are useful to the lab.
- [ ] Add export for stock and movement history.

### Material consumption from cases

Do not automatically deduct materials from every case until recipes/consumption rules are known and reliable.

- [ ] First allow manual material consumption entries linked to a case.
- [ ] Later add optional consumption templates for repeatable work.
- [ ] Allow corrections with a reason and audit trail.
- [ ] Avoid pretending that estimated material use is an exact stock measurement.

## 4.2 Expenses

- [ ] Add receipt/document attachments.
- [ ] Support recurring expense reminders or generated draft entries.
- [ ] Distinguish paid, unpaid and partially paid expenses if the real workflow requires it.
- [ ] Record expense payment events where reconciliation is needed.
- [ ] Keep asset purchases distinguishable from ordinary operating expenses.
- [ ] Add vendor filtering and date-range export.

## 4.3 Profit and loss correctness

- [ ] Distinguish invoiced revenue from cash actually collected.
- [ ] Show outstanding receivables separately.
- [ ] Decide and document whether the primary P&L is cash-basis or accrual-basis.
- [ ] Do not count an invoice as collected income merely because it was generated.
- [ ] Handle partial payments consistently.
- [ ] Define how refunds, voided invoices and expense corrections affect reports.
- [ ] Add month-wise income, expenses and net result.
- [ ] Add doctor-wise revenue and outstanding balances.
- [ ] Add expense category breakdown.
- [ ] Add CSV export and printable reports.

### Phase 4 exit criteria

- Every stock change has a traceable movement.
- Current inventory can be reconciled against its movement ledger.
- Expenses can include supporting documents.
- Reports clearly distinguish billed, collected and outstanding amounts.
- P&L calculations are documented and tested with sample transactions.

---

# Phase 5 — Dashboard, notifications and operational analytics

**Goal:** Turn the dashboard into a daily work queue rather than a page of decorative numbers.

## 5.1 Dashboard redesign

The current dashboard query now requests only fields used by its cards/detail panel and fetches later pages in bounded concurrent batches. It still loads the full case history for all-time counts and client-side drill-downs; replace that with database summaries and on-demand filtered detail queries as volume grows.

Prioritize actionable information in this order:

1. Cases needing action today.
2. Overdue cases.
3. Cases in production and their next task.
4. Cases awaiting QC.
5. Ready-to-dispatch cases and active dispatches.
6. Outstanding invoices and recent payments.
7. Low-stock items.
8. Trend summaries.

- [ ] Add links from every alert/KPI to the filtered records behind it.
- [ ] Show counts and meaningful labels, not empty charts.
- [ ] Keep the dashboard useful when there is little data.
- [ ] Use date ranges and clear definitions for every metric.
- [ ] Avoid loading the same large case dataset independently in multiple widgets.
- [ ] Use database-side aggregation for growing datasets.

## 5.2 Operational analytics

- [ ] Average turnaround time by case type.
- [ ] Cases received and completed by week/month.
- [ ] On-time delivery rate.
- [ ] Overdue case count and age.
- [ ] QC failure and remake rate.
- [ ] Technician workload and completion volume, if assignments are used consistently.
- [ ] Doctor-wise case volume.
- [ ] Invoice collection and outstanding balance trends.
- [ ] Inventory consumption and adjustment trends.

Do not show a metric until its definition and source data are reliable. For example, turnaround time must define whether it starts at receipt, production start or another event.

## 5.3 Notifications

Start with in-app notifications. Add external channels only when the underlying events are stable.

- [ ] Overdue case alert.
- [ ] Case assigned/reassigned.
- [ ] Case placed on hold.
- [ ] QC failed or passed.
- [ ] Dispatch created or delivery failed.
- [ ] Invoice issued or payment received.
- [ ] Low-stock alert.
- [ ] Add read/unread state and notification history.
- [ ] Prevent repeated alerts for the same unresolved condition.

### Phase 5 exit criteria

- Dashboard items link to the records requiring action.
- Analytics use documented definitions and verified data.
- Notifications are generated from real events and do not spam users.

---

# Phase 6 — Doctor-facing access and communication

**Goal:** Give clinics a controlled way to submit work and check case/invoice status without exposing the internal admin application.

This is deliberately last. It depends on reliable internal case, dispatch and billing workflows.

## 6.1 Doctor portal foundation

- [ ] Decide whether each clinic gets its own login or whether secure, limited links are sufficient initially.
- [ ] Link portal identities to the correct doctor/clinic record.
- [ ] Enforce clinic-level data isolation in RLS/server-side authorization.
- [ ] Do not rely on a doctor ID supplied by the browser as proof of access.
- [ ] Provide a minimal case list with safe patient references.
- [ ] Show case status and expected delivery.
- [ ] Show invoices and payment status.
- [ ] Allow invoice PDF download.
- [ ] Keep internal notes, technician details and lab-only attachments private.

## 6.2 Case submission and installable clinic portal

Start with an authenticated, phone-friendly clinic portal. It may be installable as a PWA and share the CARNIX backend, but must have a separate clinic-facing entry point and strict clinic-level data isolation.

- [ ] Create a clinic-facing case submission form with clinic identity taken from the signed-in membership, never trusted from a browser-supplied clinic ID.
- [ ] Allow supported case types and conditional prescription fields only.
- [ ] Add a stage-level tooth target selector for tooth-specific work (FDI numbering); use upper/lower/both-arch coverage for appliances that are not tooth-specific.
- [ ] Keep treatment targets separate from tooth condition. Selecting a tooth must not silently mark it missing or diagnose it; do not build a full clinical odontogram in the first release.
- [ ] Allow secure prescription/reference and scan uploads. Use private storage, scoped access, file-type/size limits, and a retention policy; do not expose public object URLs.
- [ ] Create the case in a submitted/review state and notify the lab that it needs review.
- [ ] Allow the lab to accept, request clarification or reject the submission.
- [ ] Avoid treating an online submission as an accepted production job until the lab confirms it.
- [ ] Keep clinic-facing notes/attachments distinct from internal lab notes and files.

## 6.3 Pickup requests

Model pickup requests separately from case production status. A requested collection does not mean a case has been collected or received by the lab.

- [ ] Let clinic users request a pickup, optionally linking one or more submitted cases and adding a collection note.
- [ ] Add a lab pickup inbox with clinic, requested time/window, note, and linked cases.
- [ ] Let lab staff confirm, reschedule, decline, assign a collector, mark collected, and finally mark received at the lab.
- [ ] Keep the pickup lifecycle explicit (requested, confirmed, collected, received, cancelled) and append changes to the audit/activity history.
- [ ] Notify the clinic when the lab confirms or changes the pickup plan.
- [ ] Pilot with a manual collector workflow before considering route optimization or courier APIs.

## 6.4 Communication and assisted WhatsApp intake

Treat the clinic portal as the structured source of truth. WhatsApp is an optional convenience channel, not an automatic database writer in the first release.

- [ ] Add contact preferences per clinic and start with in-app/email notifications where appropriate.
- [ ] Consider WhatsApp Business integration only after confirming provider, templates, opt-in/consent, and operational ownership.
- [ ] Receive webhook messages through a trusted server-side function; keep provider secrets out of browser code.
- [ ] Match verified sender numbers to clinic records and show incoming messages in a lab triage inbox.
- [ ] Allow staff to classify a message as a pickup request, case submission, case change, question, or other; require human confirmation before changing a case or scheduling a pickup.
- [ ] Make webhook handling idempotent and retain a traceable message/request reference.
- [ ] Automate classification or responses only after the manual flow is reliable and measured.
- [ ] Keep a record of important outbound notifications.
- [ ] Never send patient-sensitive information in a notification unless there is a clear, approved need.

### Phase 6 exit criteria

- Each clinic can only access its own records and private attachments.
- Public and clinic-facing pages expose no internal lab data.
- Submitted cases enter a controlled review process; tooth targets and appliance scope are stored as structured prescription data.
- Pickup requests have their own audited lifecycle and do not impersonate case receipt or production status.
- Case and invoice updates are consistent with the internal application.
- WhatsApp requests enter a human-reviewed inbox before they can alter operational records.

---

# Cross-phase UI and design system plan

Apply these principles incrementally. Do not redesign every screen before the underlying workflow is clear.

## Visual direction

The current app uses a dark/light token system and compact operational tables. Keep the interface restrained and work-focused, but reduce the generic “rounded card dashboard” appearance.

- [ ] Use a consistent page frame, sidebar and top bar.
- [ ] Reduce the number of large rounded containers.
- [ ] Use flat sections, table dividers and clear spacing to establish hierarchy.
- [ ] Reserve cards for grouped information that genuinely belongs together.
- [ ] Use a restrained radius scale. Avoid pills for every control.
- [ ] Use color primarily for status, warnings and primary actions.
- [ ] Improve typography hierarchy between page title, section title, field label and metadata.
- [ ] Keep tables dense enough for desktop operations while remaining readable.
- [ ] Use responsive record rows/cards on mobile where tables do not fit.
- [ ] Ensure buttons and touch targets are comfortable on mobile.
- [ ] Add keyboard focus states and accessible labels.
- [ ] Respect reduced-motion preferences.
- [ ] Keep loading, empty, error and success states consistent.

## Component consistency

Create/reuse a small set of components or shared render helpers for:

- Page heading and action area
- Filter/search row
- Data table
- Status indicator
- Form field
- Confirm dialog
- Empty state
- Loading state
- Toast/inline feedback
- Activity timeline
- Record summary

Do not introduce a frontend framework just to achieve component reuse. The current vanilla ES-module architecture can support shared modules.

## Navigation direction

As the workflow grows, consider grouping navigation by the work people perform:

- **Workspace:** Overview, Cases, Production, Dispatch
- **Business:** Doctors, Billing, Expenses, Inventory
- **Reports:** Analytics, P&L
- **Administration:** Price List, Team & Permissions, Control Panel

Only add a navigation item when its screen is ready to use.

---

# Suggested database model (logical outline)

This is a target direction, not a ready-to-run SQL migration. Confirm exact columns, naming, constraints and relationships against the live schema before implementation.

| Entity | Responsibility |
|---|---|
| `users` | CARNIX users and roles |
| `doctors` / `clinics` | Doctor and clinic directory |
| `clinic_memberships` | Authenticated clinic users and their allowed clinic scope |
| `pickup_requests` | Clinic collection requests and their independent collection lifecycle |
| `cases` | Main case record |
| `case_stages` | Billable components and price snapshots |
| `production_tasks` | Work steps and assignments |
| `case_events` | Immutable case activity/status history |
| `case_attachments` | Metadata for case files in Storage |
| `qc_reviews` / `qc_items` | Quality inspection results |
| `dispatches` | Delivery batches |
| `dispatch_items` | Cases included in a dispatch |
| `invoices` | Issued billing records |
| `invoice_items` | Historical invoice line snapshots |
| `payments` | Manual and online payment transactions |
| `invoice_public_links` | Revocable public invoice tokens |
| `inventory` | Current stock item records |
| `inventory_movements` | Stock movement ledger |
| `expenses` | Expense records |
| `notifications` | In-app notifications |
| `audit_logs` | Sensitive/admin change history |

### Important relationship rules

- A clinic can have multiple portal memberships and many cases; each portal user can only access the clinics explicitly linked to their membership.
- A clinic can have many pickup requests; a pickup may link to cases but never changes case production status merely because it was requested.
- A case can have many billable stages and production tasks. Stage-level tooth targets belong to the treatment stage; appliance arch scope is distinct from tooth condition.
- A case can have many events and attachments.
- A dispatch can contain many cases; a case can have multiple dispatch history records over time, but should not be in conflicting active dispatches.
- An invoice has many invoice items and can have many payment records.
- An invoice item should preserve the description and price used at invoice time.
- A public invoice link grants access to one invoice only.
- Inventory movements explain stock changes; the current quantity must be reconcilable with the ledger.

---

# Technical implementation standards

Apply these standards in every phase.

## Database and migrations

- Use numbered SQL migrations in `sql/`.
- Add foreign keys, check constraints and indexes for real query patterns.
- Use transactions for multi-step financial and workflow operations.
- Prefer database functions/RPCs for operations that must be atomic.
- Use `timestamptz` for event timestamps and `date` for date-only business fields.
- Store monetary values as `numeric`, not floating-point.
- Keep status values constrained and documented.
- Add indexes for foreign keys and frequently filtered/sorted columns after checking query plans.
- Avoid duplicating derived totals unless there is a documented consistency strategy.

## JavaScript and data access

- Keep the current ES-module structure.
- Extract shared data helpers rather than copying query logic across pages.
- Replace fixed `.limit(...)` patterns with pagination.
- Debounce search without losing the current filter state.
- Handle loading, empty, success and error states.
- Do not assume a Supabase update succeeded until its result has been checked.
- Avoid rendering unescaped user-supplied text into HTML.
- Keep secrets and privileged operations server-side.

## Auditability

Record actor, timestamp, action, record reference and relevant before/after values for important operations, including:

- Case status changes
- Assignment changes
- QC decisions and overrides
- Dispatch handovers and delivery outcomes
- Invoice issue/void actions
- Payment confirmations/refunds
- Inventory adjustments
- Role and permission changes

Do not log secrets, payment credentials or unnecessary patient information.

## Testing

For each feature, test:

- Admin path
- Technician path
- Unauthorized direct API request
- Empty dataset
- Invalid input
- Duplicate submission
- Network/database failure
- Mobile layout
- Existing records created before the migration
- Rollback/recovery where relevant

For payment flows, additionally test duplicate and delayed webhooks, failed payments, amount mismatch and manual reconciliation.

---

# Recommended execution order

| Order | Phase | Priority | Why |
|---:|---|---|---|
| 0 | Repository/database stabilization | Critical | Prevents building on an incomplete or insecure schema |
| 1 | Case management and workflow | Critical | Every later operational feature depends on reliable cases |
| 2 | Production, QC and logistics | High | Digitizes the physical work and delivery process |
| 3 | Billing and payments | High | Depends on stable case/invoice relationships |
| 4 | Inventory and financial reporting | High | Depends on reliable operational and payment records |
| 5 | Dashboard and analytics | Medium | Becomes meaningful once events and data are trustworthy |
| 6 | Doctor-facing portal | Later | External access should follow internal workflow maturity |

---

# Release checklist

Use this before deploying each phase.

- [ ] Database backup exists and can be restored.
- [ ] Migration tested on staging.
- [ ] Existing data migration verified.
- [ ] RLS tested with admin and technician accounts.
- [ ] Direct API access tested, not just UI visibility.
- [ ] Error handling and loading states implemented.
- [ ] Desktop and mobile layouts checked.
- [ ] Existing workflows regression-tested.
- [ ] No secrets or service-role keys exposed in frontend assets.
- [ ] Production deployment verified after release.
- [ ] README and migration notes updated.

---

# Definition of done

CARNIX should be considered operationally mature when a case can be followed from clinic receipt through production, QC, dispatch and confirmed delivery; its bill can be issued and shared securely; payments can be reconciled; inventory and expenses are traceable; and every important change has a reliable history.

The objective is not to maximize the number of screens. It is to make the real work of the laboratory visible, traceable and easier to complete.
