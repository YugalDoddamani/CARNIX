# Phase 3.1 — Atomic invoice creation preflight

**Status:** Design/preflight only. No Phase 3 migration has been authored or applied. PR #55 (Phase 2 UI/UX) was merged as `924f68f02c7e54094ffa376cf1d62c9c8925324a`. The browser fixture suite passed, but this does not satisfy live-role authorization, staging, or backup/restore release gates.

## Read-only environment findings

Supabase catalog metadata was inspected without selecting customer invoice/case rows or opening Storage objects.

- The connected CARNIX project exposes only the default `main` database branch. There is no staging branch to test against.
- The Supabase migration history lists the recent application migrations through `technician_production_only_access`, but does not recover the older missing 003–009 definitions described in the roadmap. Those definitions and their provenance still need recovery/reconciliation.
- Live `invoices` has `doctor_name`, `start_date`, `end_date`, `total`, `status` (`unpaid`/`paid`), `generated_at`, `paid_at`, nullable `created_by`, and nullable unique `invoice_number`.
- Live `invoice_items` stores invoice/case references plus description, unit price, quantity, and amount. Its invoice FK cascades on delete. `cases.invoice_id` is nullable and its FK sets null on invoice delete.
- Live `cases` has both a nullable `doctor_id` and the existing `doctor_name` text used by the current billing screen. `case_stages` stores `case_id`, `position`, `case_type`, `label`, `unit_price`, `quantity`, and `amount`.
- `next_invoice_number(p_year integer)` is `SECURITY DEFINER`, consumes `invoice_number_seq`, and formats `CARNIX-<year>-<sequence>`. Sequence consumption can leave harmless gaps after transaction rollback; invoice rows and relationships must still be all-or-nothing.
- Current invoice and invoice-item RLS policies use `can_manage_operations()` (Admin/Management). The normal browser flow still performs multiple independent writes, so the RPC must be the only client financial-write path. Current case/`case_stages` grants and policies need a focused review before deciding how to prevent direct `cases.invoice_id` tampering without breaking ordinary case edits.
- Backup/restore readiness cannot be established from the available project/branch/migration metadata. It remains unverified and must not be claimed as ready.

## Proposed 3.1 transaction contract

After gates are met, replace the browser's number reservation + invoice insert + item insert + case-link update sequence with one database RPC. The browser may request a preview, but the RPC must derive trusted invoice rows and totals from locked current database records.

The RPC should:

1. Require an authenticated Admin/Management actor using the database role helper; reject other roles at the database boundary.
2. Accept an explicit, non-empty, duplicate-free set of case IDs plus the doctor/date-range context the UI previewed. Reject malformed dates, reversed ranges, missing IDs, and mismatched doctor/date selections.
3. Lock all selected cases in deterministic UUID order. Revalidate that each still exists, still matches the requested doctor/date range, is not already invoiced, and satisfies the existing billing eligibility rules. If any selected case is stale, reject the whole request rather than silently invoice a subset.
4. Read current `case_stages` under the same transaction and calculate line amounts from trusted stage price/quantity values. Do not accept browser-supplied line amounts or totals. Preserve the current PDF description and historical invoice-item snapshot format.
5. Reserve an invoice number on the server, create the invoice and item snapshots, and link every selected case in the same transaction. Any validation, constraint, or write error rolls back every row/link. Gaps in the sequence are acceptable; partial invoice records are not.
6. Return the saved invoice ID/number and saved snapshot data needed to refresh the UI. The browser should not retry a failed creation blindly; the UI should refresh preview/history and allow deliberate resubmission.
7. Remove or narrow direct authenticated writes to invoices/items, and ensure unauthorized direct API calls cannot bypass the atomic path. Review existing table/column grants and case update paths before finalizing the policy strategy; do not assume UI visibility is authorization.

## Required tests before a migration is eligible for staging

- Admin and Management success paths; Tech, Reception, Dispatcher, Delivery Agent, anonymous, and direct table-write denials.
- Empty, duplicate, nonexistent, wrong-doctor, out-of-range, already-invoiced, and concurrently claimed case IDs leave no invoice/item/link writes.
- Concurrent creation attempts for overlapping IDs create at most one invoice and preserve the losing request's all-or-nothing behavior.
- Server-computed stage quantity/price/amount/total agree with saved PDF snapshots; browser-supplied totals are ignored.
- Rejected transactions may advance the global sequence but cannot leave invoices, invoice items, or dangling case links.
- Existing invoice numbers, statuses, totals, item snapshots, case links, and PDF output remain unchanged.

## Gate checklist before migration authoring/application

- [ ] Keep Phase 2 PR #55 merged and its release scope separate.
- [ ] Complete required signed-in Admin and Technician API/browser checks from Phase 2; fixture snapshots do not count.
- [ ] Recover and reconcile missing migration provenance (003–009) without inventing historical SQL.
- [ ] Establish a real staging target distinct from production; the current Supabase project exposes only `main`.
- [ ] Confirm a recent database backup and tested restore path; currently unverified.
- [ ] Review exact RLS, table/column grants, triggers, and the `cases.invoice_id` update path so the RPC cannot be bypassed and normal case workflows remain functional.
- [ ] Test the migration and concurrency/rollback scenarios against a schema-equivalent staging database before any production change.
- [ ] Keep the previously agreed legacy-paid-invoice decision: reconcile the existing paid invoice manually later; do not backfill a fabricated payment record.
