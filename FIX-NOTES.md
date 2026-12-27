# CARNIX — fixes applied (2026-12-27)

This is the companion to [`AUDIT.md`](AUDIT.md): what I changed, why, what you have to do to switch it on, and what I could not test.

---

## Apply these two migrations first

Both are forward-only (`BEGIN; … COMMIT;`), additive, and safe to run on live data. Nothing is dropped and no rows are rewritten.

1. `sql/20261227090000_case_write_rpcs_and_archive.sql`
   – adds `cases.archived_at / archived_by / archive_reason`, `create_case_with_stages()`, `update_case_with_stages()`, `archive_case()`, `restore_case()`.
2. `sql/20261227091000_delivery_failure_and_stop_outcomes.sql`
   – allows `delivery_stops.delivery_status = 'failed'`, adds `delivery_note`, adds `fail_delivery_stop()`, and stops "Complete all" from overwriting a failed stop.

Also do this once, in **Supabase → Authentication → URL configuration → Redirect URLs**: add `https://carnix.pages.dev/reset-password.html` (and the same path on any preview domain you use). Without it, the password-reset email link is rejected by Supabase.

**The app does not break if you apply nothing.** Each place that needs a new database function checks first: case create/edit falls back to the old path, and archive / "could not deliver" say plainly that the database update is missing instead of failing with a raw error. The archive-specific filters switch off automatically.

---

## 1. Money is now truthful (audit P0-2)

**Before:** Financial Reports counted a case as income only when `cases.payment_status = true`. Nothing in the app ever set that flag (the database rejects it on new cases), so "Income" was ₹0 for all new work no matter how much was collected. The Dashboard's "Unpaid" tile added up the same dead flag.

**Now:** one module, `assets/js/finance.js`, is the only place that answers money questions:

- receipts come from the `payments` ledger (`entry_type = 'payment'` minus `'refund'`, `status = 'confirmed'`), dated by when the money arrived;
- per-invoice paid/outstanding come from the existing `invoice_payment_summaries()` database function, so the browser never re-invents that rule;
- invoices marked paid before the ledger existed are still counted, once, in the month of the invoice.

**What you see:**

- **Financial Reports:** *Collected* (with "billed this year" underneath), *Outstanding* (money still owed, with an invoice count), *Expenses*, *Net profit*. The table has Billed / Collected / Expenses / Net / Margin per month, and the chart plots collected vs expenses — cash in, cash out.
- **Dashboard:** the "Unpaid" tile is now **Outstanding**, in rupees, and it only appears for Admin/Management (the roles allowed to see invoices at all). Everyone else sees "Ready for dispatch" there instead. The case-detail panel shows *Invoiced / Not invoiced* instead of the retired flag.

The `payment_status` column still exists and still holds old values; nothing reads it now. Removing it is a separate, riskier migration.

## 2. Case create and edit are one transaction (audit P0-1, P0-3)

**Before:** editing a case deleted every saved stage first and then inserted the new ones. If the insert failed, the case was left with no stages — a ₹0 case, silently. Creating a case had a "rollback" that always failed, because a case row with an audit event can never be deleted.

**Now:** `create_case_with_stages()` and `update_case_with_stages()` do the whole thing in one database call. Either all of it is saved or none of it is. Editing an invoiced case is refused with a clear message: the released invoice is the record of what was billed, so stages are locked and the invoice has to be voided or corrected instead (the edit form shows that note and hides "Add stage").

If the migrations are not applied yet, editing saves the case details only and tells you that the stage change needs the database update. It no longer deletes anything it cannot put back.

## 3. Delete is now Archive (audit P0-3)

**Before:** "Delete" always failed for any case that had ever produced an event, a task, a QC review, a dispatch item or an invoice line — i.e. every real case. You got a raw Postgres foreign-key string, and the dialog said "This cannot be undone".

**Now:** cases are archived. `archived_at` is set, history stays intact, and the case disappears from:

- the Cases list (there is an **Archived** filter chip to see and restore them),
- Dashboard totals and the delivery calendar,
- invoice matching ("Uninvoiced only" no longer picks up an archived case).

Restore is in the same place (row menu → Restore case). Hard delete is no longer offered anywhere in the UI.

## 4. The technician finally sees the tooth (audit P0-4 — corrected)

My audit was wrong on this one and the correction is in `AUDIT.md`. The database **does** return `arch` and `tooth_units` to technicians (`sql/20261218134000`), and the board already mapped them — the technician's *card* just never printed them. It does now, under the clinic and patient reference, on the **My Work** screen.

## 5. Dead ends removed (audit P1-1, P1-5, P1-6)

- **QC "Return to production".** A case held in Quality check had no way back to the bench; the only buttons were Pass or Override, i.e. release work that had just been rejected. Every Quality-check card now has **Return to production**, and the bulk bar has the same for a selection. It uses the existing atomic `update_production_status_bulk()` RPC (`quality-check → in-production` was already a legal transition) and asks for confirmation. The QC review stays in the history.
- **Delivery agent: "Could not deliver".** New button on each clinic stop. It asks for a short reason (3–300 characters), records `delivery_status = 'failed'` with the reason and a case event, and counts the stop as finished for route progress. A failed stop is terminal: "Complete all tasks" and "Mark delivered" leave it alone. The case itself keeps its own status on purpose — a case still in *Ready for dispatch* stays available for tomorrow's route instead of being silently marked delivered or stuck.
- **Forgot password.** A working link on the sign-in page (email + neutral message either way) and a new `/reset-password.html` that sets the new password. Previously the only recovery was asking an admin, and there is no user-management screen for the admin to use.

## 6. Smaller correctness work

- **A doctor can no longer be un-invoiceable.** The invoice dropdown now comes from the `doctors` directory (active clinics), not from the last 2 000 case rows.
- **Invoice figures keep paise.** `formatMoneyExact()` is used for invoice totals and outstanding amounts; rounding a partly-paid invoice to the rupee made it look settled.
- **The 500-case cap is now visible.** The Cases screen says "Showing the 500 most recent cases. Older cases are not loaded on this screen." when it hits the limit (server-side paging is still open — see below).

---

## What I verified, and what I could not

**Checked:** every changed page parses (`node --check`), the whole test suite passes (`node --test`: **114 pass, 0 fail**, including 8 new tests that assert the behaviour above), and every SQL claim above was read back against the full migration chain — not just one file.

**Not checked, because this sandbox has no browser, no Supabase CLI and no `psql`:**

- No SQL was executed. The migrations are verified by reading and by the existing source-text tests only. Run them on a scratch Supabase project first — especially the `delivery_stops` status-constraint replacement, which searches `pg_constraint` for the old check rather than assuming its name.
- No click-through of the new screens. The archive/restore round trip, the QC return, the failed-delivery reason and the reset email have not been exercised against a live database or a real email.
- Payment figures were not compared against a real ledger. The logic follows `invoice_payment_summaries()`, but the first thing to do after deploying is open Financial Reports for a month you know and check *Collected* against your bank statement.

## Still open

| Finding | Why it is not in this batch |
|---|---|
| P1-8 shade / material / implant fields | Needs a product decision (one free field or a small prescription form) and a schema change. Adding half of it would be noise. |
| P1-9 heavy screens | Dashboard and production board still load the whole case history. The right fix is date-bounded server queries, which touches every operational screen — a batch of its own. |
| P1-2 full server-side paging | The 500-case cap is now honest (banner) but older cases still cannot be reached from the screen. Next step: a date range that queries the server. |
| P1-10 ticket visibility | Needs a "my tickets" read policy that changes what three roles can see. Worth its own review. |
| P1-4 per-case price | A pricing decision, not a defect. Answered by question 7 in `AUDIT.md`. |
| P0-5 backups | Cannot be fixed from this repository: it needs your Supabase plan, an export of invoices/payments, and one real restore rehearsal. |

---

## Files changed

**New**

- `sql/20261227090000_case_write_rpcs_and_archive.sql`
- `sql/20261227091000_delivery_failure_and_stop_outcomes.sql`
- `assets/js/finance.js` — the single money read model
- `assets/js/db-capabilities.js` — "is the new database shape there yet?" checks
- `reset-password.html`
- `tests/money-ledger-and-case-lifecycle.test.mjs` — 8 new tests

**Changed**

- `assets/js/pages/pl.js` — rewritten money reporting
- `assets/js/pages/dashboard.js` — Outstanding tile, archived cases excluded, invoiced/not-invoiced fact
- `assets/js/pages/cases.js` — atomic create/edit, archive instead of delete, archived filter, not-invoiced stat, 500-case banner
- `assets/js/pages/billing.js` — doctors directory, archived cases excluded, paise-accurate invoice figures
- `assets/js/pages/production-board.js` — arch/teeth on My Work, QC return to production
- `assets/js/pages/delivery-agent.js` — "Could not deliver" with a reason
- `assets/js/formatting.js` — `formatMoneyExact()`
- `assets/js/app.js` — cache-busting versions bumped so browsers pick the new files up
- `index.html` — "Forgot your password?"
- `assets/css/auth.css`, `assets/css/delivery-agent.css`, `assets/css/refinements.css` — the small amounts of new styling
- `AUDIT.md` — P0-4 corrected, P1-7 retracted, §7 status column
- `README.md` — the update section at the top
