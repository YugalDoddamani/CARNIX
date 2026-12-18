# CARNIX Phase 3 — Billing, payments & shareable invoices

**Status:** Phase 3.1 preflight/design is underway after Phase 2 UI/UX PR #55 merged (`924f68f02c7e54094ffa376cf1d62c9c8925324a`). No Phase 3 schema migration has been authored or applied and no invoice/payment records have been changed. The latest live-schema findings and proposed atomic-invoice contract are in [`phase-3-invoice-creation-preflight.md`](phase-3-invoice-creation-preflight.md). Work follows [`phase-wise-implementation-roadmap.md`](phase-wise-implementation-roadmap.md), including its requirement to complete and verify each phase before starting the next.

## Current application and database baseline

Read-only inspection of CARNIX Supabase `main` and the repository found:

- The billing screen in `assets/js/pages/billing.js` currently creates an invoice in multiple browser requests: it reserves a number using `next_invoice_number`, inserts the invoice, inserts `invoice_items`, and then links cases. A failure can leave partially completed state; cleanup is best-effort from the browser.
- Invoice line items are snapshots of descriptions, unit prices, quantities, and amounts. The implementation must preserve them and must calculate trusted values from locked case/stage rows, not accept totals supplied by the browser.
- `invoices.status` currently permits only `unpaid` and `paid`; invoices have `total`, `generated_at`, `paid_at`, and nullable `created_by`. Invoice numbers are unique. The existing `next_invoice_number(integer)` is `SECURITY DEFINER` and draws from `invoice_number_seq`.
- `invoice_items.invoice_id` currently cascades on invoice deletion. `cases.invoice_id` currently becomes null when an invoice is deleted. The UI currently offers invoice deletion, unlocks cases, and marks invoices paid/unpaid by updating invoice and case flags separately.
- `invoices` and `invoice_items` have RLS enabled with admin-only policies. The existing case-update policy remains broad for authenticated users; financial write paths must not rely on UI hiding.
- `payments`, public invoice links, and gateway/webhook functions do not exist in the repository's current implementation. The Cloudflare Pages middleware only injects public Supabase configuration; it is not an invoice-token endpoint.
- The live CARNIX project reports only the default `main` database branch. No separate staging branch was listed. Backup/restore readiness and Production/Preview mapping remain unverified.

This was catalog/code inspection; no customer invoice contents or Storage objects were read.

## Phase 3 implementation sequence

1. **Clear prior-phase and release gates.** Phase 2 browser checks and separate real admin/technician API checks remain outstanding. Recover older migration provenance and establish a staging target plus a verified backup/restore path before applying financial schema changes, as required by the roadmap.
2. **Atomic invoice creation (3.1).** Design a transactional RPC that validates the selected doctor/date range/case IDs; locks eligible, currently uninvoiced cases in deterministic order; obtains the invoice number server-side; snapshots current case stages; creates the invoice and items; and links all cases as one transaction. Any invalid, duplicate, stale, or concurrent request must leave no partial invoice. Preserve current snapshots and avoid changing old records.
3. **Payment ledger and manual payments (3.2).** Add immutable payment/adjustment records and a trusted RPC for admin-recorded cash, UPI, and bank transfers, including partial payments and reversals. Derive outstanding balances from invoice totals and confirmed entries. Do not silently rewrite payment history.
4. **Reconcile legacy invoice status deliberately.** The database currently has `unpaid`/`paid` plus `paid_at`, but no payment ledger. Before writing a backfill, agree whether legacy `paid` rows should receive a clearly identified legacy payment record (with provenance and nullable date where appropriate) or remain represented only by the old status. Do not imply that unrecorded method, actor, or exact payment time is known.
5. **Public invoice links (3.3).** Keep links narrowly scoped, revocable, optionally expiring, token-hashed, mobile-friendly, and served through an edge/server endpoint with abuse controls. Never expose service-role credentials or internal case/patient/admin data.
6. **Gateway integration (3.4).** Defer provider choice until business-account eligibility, settlement, fees, supported methods, and webhook behavior are confirmed. Payments must be created/confirmed server-side; browser redirects are not proof of payment; webhook processing must be signature-verified, idempotent, and reconciled to invoice, currency, amount, and provider reference.

## Release gates and open decisions

- No production/main migration until the roadmap's backup and staging prerequisites are met and the exact SQL has been reviewed and tested there.
- No public invoice link or payment endpoint until its server-side runtime, rate limiting, token lifecycle, and privacy scope are specified.
- No gateway selection or secret creation until the business/provider decision is made.
- **Legacy paid-invoice decision:** the user chose to reconcile the existing paid invoice manually later. Do not backfill a payment-ledger row for it or invent its payment method/actor as part of Phase 3's initial migration. Preserve the current invoice record/status until separately reconciled.
- Complete Phase 2 browser and real-account verification before calling Phase 2 complete or releasing Phase 3.

## Phase 3 exit criteria

Use the acceptance criteria in the roadmap: invoice creation is atomic; snapshots and numbering are stable; balances reconcile with immutable full/partial/manual payment history; public links are revocable and expose only intended invoice data; gateway-confirmed payments depend on verified, idempotent server-side events; and existing PDF output and historical invoice values remain intact. Test duplicate/concurrent invoice creation, partial/full/reversed payments, unauthorized direct API calls, invalid/stale selections, provider failure/replay if a gateway is selected, empty/error states, and phone workflows.
