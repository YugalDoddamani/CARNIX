# CARNIX Phase 1 — Live schema reconciliation (read-only)

**Status:** Historical pre-implementation snapshot. Five Phase 2 migrations were applied to CARNIX Supabase `main` later on 2026-12-12; see the [Phase 2 implementation record](phase-2-production-qc-logistics-plan.md).
**Audited:** 2026-12-12
**Target:** Supabase project named `CARNIX`, active/healthy, region `ap-northeast-1`, PostgreSQL 17.11.0.003.

> The original inspection queried project metadata and PostgreSQL catalogs only. It did not read application/customer rows, inspect object contents, write SQL, change settings, or create/apply migrations. No backup or staging environment was verified at that time.

> **Post-audit update:** The Phase 2 foundation later added `case_events`, `production_tasks`, `qc_reviews`, `dispatches`, and `dispatch_items`, added the `cases.remake_of_case_id` link, and expanded the case status constraint without changing existing case rows. The original observations below describe the schema before those migrations; they are retained as the baseline, not as a statement of today's complete schema.

## Project and migration record

- The connected Supabase account now exposes the CARNIX project that matches the repository configuration. Only that project was inspected; the other listed project was not queried.
- Supabase's migration-history listing returned no entries. `supabase_migrations.schema_migrations` was not present in the inspected database. This does **not** establish that the live schema is pristine; the schema contains many objects absent from tracked migrations.
- Repository SQL currently tracks only `sql/001_schema.sql` and `sql/002_seed_price_list.sql`. Live migration definitions 003–009, described by the repository README, have not been recovered or reconciled. Do not invent, replay, or edit already-applied migrations.
- Supabase branch enumeration showed only the default `main` branch for this project; no staging database branch was visible. This does not rule out a separate staging project under another authorized account.
- Production/Preview deployment mapping, a staging target, backup recency, and restore readiness remain unverified.

## Pre-Phase-2 public schema snapshot

At the time of the original audit, nine application tables were present: `users`, `price_list`, `cases`, `case_stages`, `expenses`, `inventory`, `invoices`, `invoice_items`, and `settings`.

| Area | Live catalog observation | Phase 1 relevance |
|---|---|---|
| Cases | UUID `id`; doctor and patient remain text fields; `received_date`, `delivery_date`, `delivered_at`, status, payment flag, notes, invoice FK, creator and timestamps. No stable case code, doctor FK, priority, assigned technician, or special-instructions field. | The planned reference/directory/priority/assignment fields need a reviewed, additive migration and a legacy-data mapping. `delivered_at` is a date, not a timestamp. |
| Case status | A check constraint allows only `in-queue`, `delivered`, and `complete`. `received` is not accepted by the live constraint. | Do not add workflow statuses in UI until migration sequencing and an explicit mapping for existing values are defined. |
| Case stages | `case_stages` exists with case FK (`ON DELETE CASCADE`), position, case type, label, unit price and quantity; `amount` is a generated column (`unit_price * quantity`). | This is the live billing-stage structure; preserve invoice/financial snapshots. `case_stages` has no case-event/history companion. |
| History | No `case_events` table was found in the public application schema. | Status/assignment history is a schema prerequisite, not something the UI can safely simulate. |
| Doctors | No doctor/clinic directory table was found. Cases and invoices still store doctor names as text. | Directory introduction needs a carefully staged backfill that retains existing display names and invoice history. |
| Financials | `invoices.invoice_number` is unique; invoice items snapshot descriptions, quantities, unit prices and amounts. Cases reference invoices with `ON DELETE SET NULL`; invoice items reference invoices with `ON DELETE CASCADE`. | Keep invoice snapshots and references intact; never rewrite case stages as a substitute for historical invoice items. |
| Other app schema | `settings` includes bank/UPI/contact/invoice JSON configuration and quota. `users.role` is constrained to `admin`/`tech`. | Configuration and roles are already part of live schema despite not being represented by tracked migrations. |

The tracked initial schema differs materially: it defines case billing columns directly on `cases`, includes `received` in the status check, and has no `case_stages` or `settings` table. The live structure therefore cannot be reconstructed by treating `001_schema.sql` as a current baseline.

## Actor and timestamp traceability

- `cases.created_at` is a `timestamptz` column with a `now()` default. The current case-creation insert omits this field, so PostgreSQL normally records a date and time automatically.
- `cases.created_by` exists as a nullable FK to `users(id)`, but the current case-creation insert does not send it and no case-insert trigger populates it. The creator is therefore **not reliably captured** for newly entered cases.
- `cases.updated_at` is maintained by a before-update trigger, but there is no `updated_by` field and no case change-history table to retain prior values or identify who made each change.
- There is no dispatch table or dispatch event history. `cases.delivered_at` is only a `date`; the current UI's “Mark delivered” action stores today's date and does not capture a dispatcher, dispatch timestamp, delivery proof, or dispatch record. Delivery confirmation is not equivalent to dispatch tracking.

The Phase 1 roadmap calls for created/updated actor references and a chronological case event history. Dispatches, dispatch items, handover person/time, method, and outcome are later Phase 2 logistics scope. They are planned requirements, not currently collected audit data.

## Pre-Phase-2 authorization and triggers (catalog inspection only)

At the time of the original audit, RLS was enabled on all nine public application tables. Policies were inspected, but no account-based API authorization tests were run.

- `cases` SELECT and INSERT policies allow authenticated users. UPDATE is allowed to any authenticated user (without an admin role predicate); DELETE is restricted through `is_admin()`.
- `case_stages` SELECT, INSERT, UPDATE and DELETE policies allow any authenticated user. This includes destructive stage changes, subject to the FK cascade behavior.
- Finance/settings/price-list writes and inventory writes use `is_admin()`; their read policies are distinct. Users can read their own profile or all profiles as admin.
- The `branding` bucket exists and is public. Object reads are allowed for that bucket; writes/deletes require `is_admin()`.
- The auth signup trigger `on_auth_user_created` calls `handle_new_user()`. Its current definition hard-codes new users to role `tech` (it does not trust a requested role from user metadata).
- `cases`, `expenses` and `inventory` have `updated_at` triggers. No case-status event trigger was observed.

**Security follow-up:** The live case/case-stage policies do not match a least-privilege technician workflow. Any policy correction must be separately reviewed and tested with staging accounts; this audit did not change or attempt to exploit those policies.

## Phase 1 implications and next safe steps

The current case editor saves the case header, deletes stage rows, and inserts replacement stages in separate client requests. That is not transactional; a failed request can leave a partial edit. A reviewed database-side transaction/RPC is needed before broad case-stage editing can be considered reliable. The current working-branch UI adjustment preserves saved unit prices by default, but does not make the multi-request save atomic.

At the time of this original audit, the live migration listing was empty and no Phase 1 or Phase 2 migration had been prepared or approved. After the audit, the user explicitly directed work on CARNIX `main`; the seven additive Phase 2 migrations are documented in [`phase-2-production-qc-logistics-plan.md`](phase-2-production-qc-logistics-plan.md). They do not reconstruct live changes 003–009 or alter existing business rows.

Remaining gaps: recover older migration provenance; confirm Production/Preview mapping; verify backup and restore readiness; test RLS using actual separate admin and technician accounts; complete stable case identity/doctor/assignment foundations; and complete browser/account-based testing of the Phase 2 app integration. No earlier status history was inferred. The user accepted direct-main risk for the seven migrations already applied; future changes should still have a reviewed diff, a tested rollback/restore path where possible, and post-deployment checks.
