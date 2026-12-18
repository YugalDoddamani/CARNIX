# CARNIX Phase 3 — Billing, payments & shareable invoices

**Status:** Phase 2 UI/UX PR #55 is merged (`924f68f02c7e54094ffa376cf1d62c9c8925324a`); Phase 3 foundations were merged in PR #56 (`fcc7add7816c4775d3c81d8532cb42baf04c528e`). Phase 3.1 atomic invoice creation, 3.2 append-only manual payment/refund ledger, and 3.3 token-scoped public invoice links are implemented and applied to the connected Supabase `main` project. The invoice viewer Edge Function is active with JWT verification disabled and token-scoped/public-safe responses. No invoice or payment rows were rewritten or read. By product decision, no payment provider/online checkout is in scope now; cash and direct bank payments are recorded manually. Live browser/API transaction verification remains incomplete. Preflight and verification notes are in [`phase-3-invoice-creation-preflight.md`](phase-3-invoice-creation-preflight.md).

## Current application and database baseline

Read-only inspection of CARNIX Supabase `main` and the repository found:

- The billing screen now calls `create_invoice_atomic` once. The database locks and revalidates every selected case and its current stages, reserves the number server-side, snapshots invoice items, and links the cases in one transaction. The former browser-side multi-request path and best-effort cleanup were removed.
- Invoice line items remain snapshots of descriptions, unit prices, quantities, and amounts; trusted values are calculated from locked case/stage rows, never accepted from browser totals.
- `invoices.status` permits `unpaid` and `paid`; invoices have `total`, `generated_at`, `paid_at`, and nullable `created_by`. Invoice numbers are unique. The existing `next_invoice_number(integer)` is `SECURITY DEFINER` and draws from `invoice_number_seq`.
- `invoice_items.invoice_id` still cascades on invoice deletion and `cases.invoice_id` still becomes null if an invoice is deleted. The deletion action was removed from the UI and direct client invoice/item deletes are revoked; the database FK behavior is retained for service-level maintenance. The existing paid/unpaid action remains and changes the invoice status/date.
- `invoices` and `invoice_items` have RLS enabled with management-only reads. The migration removes direct client invoice/item inserts and deletes, limits invoice updates to `status`/`paid_at`, and guards case invoice-link changes so only the atomic workflow or service role can create/clear links. Other case-update paths are unchanged.
- `payments` is an append-only INR event ledger with management-only reads, server-side idempotent manual cash/UPI/bank-transfer recording, partial payments, reasoned refunds, and derived outstanding balances. Legacy paid invoices remain marked as `Paid · legacy`; no historical method, actor, or payment event was invented. Issued invoices can be reason-voided only when no payment events exist; their snapshots remain in history and cases are unlocked for correction.
- Public invoice links store only SHA-256 token hashes, support one active token per invoice, optional expiry (up to one year), revocation, a persisted per-link rate cap plus Edge per-IP best-effort throttling, and a standalone responsive read-only viewer/PDF. The Edge Function never returns invoice or case IDs, patient data, or notes. It exposes only selected invoice snapshot and configured public payment/contact details.
- The live CARNIX project reports only the default `main` database branch. No separate staging branch was listed. Backup/restore readiness and Production/Preview mapping remain unverified.

Preflight and post-deployment checks used schema/catalog metadata; no customer invoice contents or Storage objects were read.

## Phase 3 implementation sequence

1. **Verify atomic invoice creation (3.1).** Source tests and live catalog/privilege checks pass. Still required: authorized browser/API success, unauthorized role/direct-write checks, and an explicit duplicate/concurrent request test against safe test records.
2. **Verify payment ledger (3.2).** Manual cash/UPI/bank entries, partial/full balances, immutable refund events, idempotency keys, management-only reads, and legacy-paid preservation are implemented. Still required: signed-in role tests and realistic transaction/refund smoke tests.
3. **Reconcile legacy invoice status deliberately.** Preserve existing `paid` rows as legacy-settled until the user manually reconciles them; do not backfill or infer method, actor, or timestamp. This implements the previously chosen no-fabricated-history approach.
4. **Verify public invoice links (3.3).** Token hashing, replacement/revocation, expiry, safe payload filtering, the responsive public page/PDF, and persistent per-link rate limiting are implemented and deployed. Still required: browser/device test with a generated safe invoice link, and revoked/expired/rate-limit checks end-to-end.
5. **Payment-provider scope (3.4).** No provider, hosted checkout, or webhook is to be integrated for now. The user chose direct cash/bank payments; staff record received funds through the manual immutable ledger. Revisit gateway integration only if the product direction changes.

## Release gates and open decisions

- The atomic-invoice migration above is already applied to `main` following the user's direction that the system is not yet in application. For any further production/main financial migrations, meet the roadmap's backup and staging prerequisites and review/test the exact SQL first.
- Public invoice infrastructure is deployed, but do not send real clinic links until the end-to-end browser check and correct public-facing lab/payment settings are verified.
- No gateway order/webhook endpoint or provider secret under the current direct-payment-only decision. If that decision changes later, confirm provider eligibility and keep credentials out of source control and chat.
- **Legacy paid-invoice decision:** the user chose to reconcile the existing paid invoice manually later. Do not backfill a payment-ledger row for it or invent its payment method/actor as part of Phase 3's initial migration. Preserve the current invoice record/status until separately reconciled.
- Complete Phase 2 browser and real-account verification before calling Phase 2 complete or releasing Phase 3.

## Phase 3 exit criteria

Use the acceptance criteria in the roadmap: invoice creation is atomic; snapshots and numbering are stable; balances reconcile with immutable full/partial/direct manual payment history; public links are revocable and expose only intended invoice data; and existing PDF output and historical invoice values remain intact. No provider is selected under the current product decision. Test duplicate/concurrent invoice creation, partial/full/refunded payments, unauthorized direct API calls, invalid/stale selections, empty/error states, and phone workflows. If online payments are later requested, add verified, idempotent provider events and their failure/replay tests.
