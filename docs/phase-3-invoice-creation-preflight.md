# Phase 3.1 — Atomic invoice creation preflight

**Status:** Implemented and applied on Supabase `main` in [`../sql/20261218124254_phase3_atomic_invoice_creation.sql`](../sql/20261218124254_phase3_atomic_invoice_creation.sql); client integration is in `assets/js/pages/billing.js`. The migration adds the atomic RPC, prevents direct authenticated invoice/item creation and case invoice-link changes, and removes invoice deletion from the UI. The subsequent payment-ledger/public-link migrations are recorded in [`phase-3-billing-payments-plan.md`](phase-3-billing-payments-plan.md); the public viewer Edge Function is active. No invoice or payment records were rewritten or read. Browser success-path, real-role authorization, duplicate/concurrent transaction, and backup/restore verification remain outstanding. PR #55 (Phase 2 UI/UX) was merged as `924f68f02c7e54094ffa376cf1d62c9c8925324a`.

## Read-only environment findings

Supabase catalog metadata was inspected without selecting customer invoice/case rows or opening Storage objects.

- The connected CARNIX project exposes only the default `main` database branch. There is no staging branch to test against.
- The Supabase migration history lists the recent application migrations through `technician_production_only_access`, but does not recover the older missing 003–009 definitions described in the roadmap. Those definitions and their provenance still need recovery/reconciliation.
- Live `invoices` has `doctor_name`, `start_date`, `end_date`, `total`, `status` (`unpaid`/`paid`), `generated_at`, `paid_at`, nullable `created_by`, and nullable unique `invoice_number`.
- Live `invoice_items` stores invoice/case references plus description, unit price, quantity, and amount. Its invoice FK cascades on delete. `cases.invoice_id` is nullable and its FK sets null on invoice delete.
- Live `cases` has both a nullable `doctor_id` and the existing `doctor_name` text used by the current billing screen. `case_stages` stores `case_id`, `position`, `case_type`, `label`, `unit_price`, `quantity`, and `amount`.
- `next_invoice_number(p_year integer)` is `SECURITY DEFINER`, consumes `invoice_number_seq`, and formats `CARNIX-<year>-<sequence>`. Sequence consumption can leave harmless gaps after transaction rollback; invoice rows and relationships must still be all-or-nothing.
- Before the migration, invoice and invoice-item RLS policies used `can_manage_operations()` (Admin/Management). The deployed migration now gives management read access, restricts invoice updates to `status`/`paid_at`, revokes direct authenticated invoice/item inserts/deletes, and guards changes to `cases.invoice_id` while preserving other case updates. Read-only post-deployment catalog checks confirmed the function, trigger, policies, and expected authenticated table/column privileges.
- Backup/restore readiness cannot be established from the available project/branch/migration metadata. It remains unverified and must not be claimed as ready.

## Implemented 3.1 transaction contract

The browser now replaces its prior number reservation + invoice insert + item insert + case-link update sequence with one database RPC. The browser may request a preview, but the RPC derives trusted invoice rows and totals from locked current database records.

The deployed RPC:

1. Require an authenticated Admin/Management actor using the database role helper; reject other roles at the database boundary.
2. Accept an explicit, non-empty, duplicate-free set of case IDs plus the doctor/date-range context the UI previewed. Reject malformed dates, reversed ranges, missing IDs, and mismatched doctor/date selections.
3. Lock all selected cases in deterministic UUID order. Revalidate that each still exists, still matches the requested doctor/date range, is not already invoiced, and satisfies the existing billing eligibility rules. If any selected case is stale, reject the whole request rather than silently invoice a subset.
4. Read current `case_stages` under the same transaction and calculate line amounts from trusted stage price/quantity values. Do not accept browser-supplied line amounts or totals. Preserve the current PDF description and historical invoice-item snapshot format.
5. Reserve an invoice number on the server, create the invoice and item snapshots, and link every selected case in the same transaction. Any validation, constraint, or write error rolls back every row/link. Gaps in the sequence are acceptable; partial invoice records are not.
6. Return the saved invoice ID, number, doctor/date range, total, and item count. The browser refreshes history after success and reports a refresh failure as a saved invoice, avoiding an accidental duplicate retry. On an RPC error, the user must refresh the preview before deliberate resubmission.
7. Direct authenticated invoice/item creation/deletion is revoked, invoice updates are restricted to status/date fields, and a trigger prevents direct case invoice-link changes. Post-deployment catalog checks confirmed these restrictions; runtime role/API verification is still required.

## Verification still required after deployment

- Verify Admin and Management success paths; Tech, Reception, Dispatcher, Delivery Agent, anonymous, and direct table-write denials.
- Exercise empty, duplicate, nonexistent, wrong-doctor, out-of-range, and already-invoiced case selections; each must leave no invoice/item/link writes.
- Exercise concurrent creation attempts for overlapping IDs; at most one invoice may be created and the losing request must remain all-or-nothing.
- Compare server-computed stage quantity/price/amount/total with saved PDF snapshots; confirm browser-supplied totals are ignored.
- Verify a rejected transaction may consume a sequence value but cannot leave invoices, items, or dangling case links.
- Confirm existing invoice numbers, statuses, totals, item snapshots, case links, and PDF output remain unchanged.

## Follow-up gates

- [x] Keep Phase 2 PR #55 merged and its release scope separate.
- [ ] Complete required signed-in Admin and Technician API/browser checks from Phase 2; fixture snapshots do not count.
- [ ] Recover and reconcile missing migration provenance (003–009) without inventing historical SQL.
- [ ] Establish a real staging target distinct from production; the current Supabase project exposes only `main`.
- [ ] Confirm a recent database backup and tested restore path; currently unverified.
- [x] Review live RLS, table/column grants, trigger, and invoice-link path using read-only catalog checks; normal case-workflow smoke checks remain outstanding.
- [ ] Run browser and adversarial/concurrency tests against safe test records before declaring 3.1 verified.
- [ ] Keep the previously agreed legacy-paid-invoice decision: reconcile the existing paid invoice manually later; do not backfill a fabricated payment record.
