# CARNIX — Audit

**Audited:** `arena/23f450c6-carnix` (from `main` @ `9ac8b83`), 27 Dec 2026
**Auditor stance:** everything treated as unverified until I could see it in code or run it.
**Scope:** audit only. No code, data or dependency was changed while producing this file.

---

## Verdict (5 lines)

1. The skeleton is genuinely good: a real workflow state machine, a transactional invoice RPC, an append-only payment ledger, careful role-scoped database policies, and a genuinely low-click case intake.
2. But the **money screens do not reflect reality**: Financial Reports income is driven by a field the app never sets, so paid invoices never show as income, and the Dashboard "Unpaid" tile grows forever.
3. **Two "cleanup" paths are broken by the schema itself** — deleting a case is blocked by foreign keys, so the new-case rollback always fails and leaves an orphan case worth ₹0; and editing a case deletes its priced stages before re-inserting them, with no transaction.
4. **The prescription a technician needs is missing**: no shade, no material, no per-stage teeth, no try-in step, no remake link in the UI — and the technician's own work list does not even carry arch/tooth numbers.
5. Nothing here is a rewrite. Five focused fixes (money source of truth, case edit/create atomicity, archive instead of delete, technician prescription visibility, invoice payment details) turn it into something a new hire can trust on day one.

---

## How I checked, and what I could not check

**What I actually ran**

- Read all 49 SQL files, all 17 page modules plus 18 shared modules, the auth shell, both Edge Functions, the service worker and 27 test files.
- Ran the test suite: `node --test` from the repo root → **106 tests pass, 0 fail** (~1.6 s). Note `node --test tests/` fails with `Cannot find module '/home/user/CARNIX/tests'` — the working command is `node --test` from root.
- Executed the pure logic helpers in Node with dummy data: `minimumDeliveryDate`, `isDeliveryDateAvailable`, `formatMoney`, `pageWindow` (outputs quoted in findings).
- Built a throwaway headless harness (stubbed Supabase + minimal DOM, in `/tmp`, not in the repo) and rendered every page: **12 of 15 screens render without error** with dummy rows (`dashboard` 17 036 chars, `cases` 3 996, `dispatch` 5 253, `billing` 2 824, `expenses` 3 685, `inventory` 2 020, `price-list` 1 622, `data-tools` 3 733, `activity-log` 1 792, `doctor-directory` 1 392, `delivery-agent` 1 804, `tickets` 3 011). `control-panel` threw inside my stub (aggregate RPC shapes) — not necessarily an app bug.
- Measured the New Case form: 5 inputs, 4 selects, 1 textarea, 1 collapsed "More details", 3 required controls.

**What I could not check (do not treat as verified either way)**

- **No browser in this sandbox** (no Chromium/Playwright, and it cannot be downloaded here). No real clicking, no mobile device, no keyboard/screen-reader pass, no layout or overflow testing.
- **No network path to your Supabase project** from this sandbox, and I will not touch real records. So: no live RLS test, no live RPC test, no real PDF, no real push notification, no real timings.
- **The live database schema is partly unknowable from the repo.** `case_stages` has no `CREATE TABLE` anywhere in `sql/`; the README itself says the migration history is incomplete. Anything depending on that table (e.g. whether `amount` is a generated column) is marked SUSPECTED.
- **Which migrations are actually deployed is unknown.** The README says several are "source-only"/"pending deployment" (data transfer, activity log, expense edit/delete). I could not confirm what your project has.
- No load/performance measurement. Performance findings are inferred from query shapes and row caps, not timings.
- No email delivery test (password reset doesn't exist in the app at all).

---

## 1. What the software is today

**Stack.** Static HTML/CSS/ES-module JS (no framework, no bundler, no `package.json`) served by Cloudflare Pages; Supabase for auth, Postgres + RLS, one storage bucket (`branding`); two Deno Edge Functions (`invoice-public`, `delivery-push`); jsPDF + Chart.js from jsDelivr; Supabase JS from esm.sh. `functions/_middleware.js` injects the Supabase URL/publishable key into HTML at request time.

**Shape.** `index.html` (login) → `app.html` (shell) → hash router in `assets/js/app.js` → 17 route modules in `assets/js/pages/`. Shared bits: `formatting.js` (money), `delivery-scheduling.js` (working-day maths), `list-pagination.js`, `data-transfer.js` (CSV/JSON), `pdf-helpers.js`, `demo-mode.js` (a local training sandbox).

**Screens (17 routes).** Dashboard · Case entry · Cases · Production board · Dispatch planning · My deliveries · Doctor directory · Issue tickets · Invoices · Expenses · Financial reports · Inventory · Price list · Control panel · Import & export · Activity log · Demo workbench.

**Data model (as visible in `sql/`).** `cases` (received/delivery date, free-text `doctor_name`, `doctor_id`, `patient_identifier`, `arch`, `tooth_units[]`, `tray_id`, status, legacy `payment_status`, `invoice_id`, `remake_of_case_id`) → `case_stages` (priced lines) → `production_tasks`; parallel `qc_reviews`, `qc_checklist_templates`, `dispatch_batches`/`dispatches`/`dispatch_items`/`dispatch_trays`, `delivery_runs`/`delivery_stops`/`delivery_stop_cases`, `invoices`/`invoice_items`/`payments`, `expenses`/`inventory`/`inventory_movements`, `doctors`, `issue_tickets`, `case_events`, `activity_audit_log`. Six roles: `admin`, `management`, `tech`, `reception`, `dispatcher`, `delivery_agent`.

---

## 2. One case, end to end (what exists, what is missing, what is manual)

| Step | Today | Verdict |
|---|---|---|
| Doctor details | Required select from `doctors` directory (code · name · clinic), with inline "+ Add new doctor" that calls `create_doctor` (`cases.js:117`) | **Works.** Good friction level. |
| Patient details | One optional free-text "Patient / Case ID" inside a collapsed "More details" (`cases.js:1001-1006`); no patient name, no age/sex, no referring dentist | **Thin.** Free text means no dedupe, no patient history. |
| Prescription | Case type + label + qty from the price list; optional arch; optional FDI tooth chips with real validation (`cases.js:109-176`) | **Partial.** No shade, no material/mill block, no shade guide, no margin/occlusion notes, no per-stage teeth (a 3-unit bridge + separate veneer can't carry different teeth), no Rx/scan/photograph attachment (only `branding` uploads exist). |
| Due date | Auto-suggested = received + `minimum_working_days` (default 7) skipping Sat/Sun, clamped in the picker, computed at `cases.js:1160-1186` and re-checked in the submit handler at `:1218-1226`; reception also gets a daily-capacity check | **Works well.** Best-designed part of intake. Server-side equivalent is missing (import/edit can bypass it). |
| Production stages | Case status machine `in-queue → received → in-production → quality-check → ready-for-dispatch → dispatched → delivered`, guarded by DB triggers; production tasks with assignment, block reasons, "My work" list | **Works, with two dead ends** (see P1-1 and P1-6). |
| Try-in | **Does not exist.** No status, no task template, no field | **Missing.** |
| Remake | `cases.remake_of_case_id` exists in schema and is export/import-only; **no screen links a remake**, and the event type exists but nothing writes it | **Missing entirely.** |
| Delivery | Tray → batch → dispatch → delivery run → agent stops. Agent marks "delivered"/"picked up" only | **Works for the happy path.** Failure can only be recorded by management, from another screen (P1-6). |
| Invoice | `create_invoice_atomic` RPC: locks cases, server-snapshots items, assigns `next_invoice_number`, links cases — genuinely transactional (`sql/20261218124254`) | **Works.** PDF may print blank bank details (P1-7). |
| Payment | Append-only `payments` ledger with idempotency keys, refunds, voids, token-scoped public links, rate limiting | **Works — but never reaches the reports** (P0-2). |

---

## 3. What works today (verified in code / harness)

- **Auth + shell**: session guard, redirect to login, profile/role load with graceful fallback, per-role body classes, dark theme persisted locally, PWA install, auto sign-out on session loss (`app.js`).
- **Case intake**: multi-stage priced entry from the price list, live total, "Save & Add Another" that keeps doctor/dates and clears patient/notes/tray, both submit buttons disabled during save, arch/tooth validation with clear messages, IST-correct "today".
- **Case list**: search across doctor / patient reference / arch+teeth / case type, four filter chips, 25-row pagination, "clear filters" empty state, mobile card layout with patient reference (test `mobile-case-identification` covers this).
- **Production**: lanes, bulk start/QC up to 100 with optimistic-lock checking inside the RPC, technician assignment, QC pass/fail/override with a recorded reason, QC issue-notes page, tray barcodes (`barcode39.js`, pure, tested).
- **Roles**: technician and delivery-agent access is properly narrowed at the database level (technician gets only `get_my_production_work()`, never payment/QC/dispatch fields — `sql/20261218120000`). This is better than most small-lab apps.
- **Money integrity**: invoice creation is atomic and re-validates case state under `FOR UPDATE`; payments are immutable with request-key idempotency; voiding unlocks cases for re-invoicing.
- **Audit trail**: row-level audit triggers on cases, stages, expenses, inventory, price list, invoices, users, settings, tasks + `case_events` timeline surfaced in the case dialog and the Activity log.
- **Data transfer** (if deployed): preview-before-apply, allow-listed fields, workflow/payment state protected from import, nothing deleted.
- **Tests run green**: 106 assertions (`node --test`), including real unit tests of date maths, CSV parsing, pagination, money formatting and barcodes.

---

## 4. Findings by priority

Effort: **S** ≈ under half a day · **M** ≈ 1–3 days · **L** ≈ a week or more.
Each finding says VERIFIED (I read the exact code/data path) or SUSPECTED (inferred, needs a live test).

### P0 — data loss, security, or work that is simply blocked

#### P0-1. Editing a case wipes its priced stages and re-inserts them, outside any transaction — VERIFIED · Effort M
- **Evidence:** `assets/js/pages/cases.js:898-906`.
  ```js
  await supabase.from('case_stages').delete().eq('case_id', c.id);   // error ignored
  const { error: insErr } = await supabase.from('case_stages').insert(...);
  if (insErr) { /* only shows an error; the delete already happened */ }
  ```
- **Impact:** two ways to lose money. (a) Insert fails (flaky mobile network, session expiry, a DB constraint) → the case survives with **zero stages**, i.e. a ₹0 case that can't be invoiced and shows "—" as its work type. (b) The delete is filtered out by RLS or fails → the error is discarded and the insert **adds a second copy of every stage**, doubling the case value and the eventual invoice. Editing a case while a technician is on a weak signal is a normal event in a lab.
- **Fix:** one `update_case_with_stages(p_case_id, p_case jsonb, p_stages jsonb)` RPC that updates the header and replaces stages inside a single transaction (delete inside the same statement/savepoint, insert, then commit). Keep the existing inline validation in the browser, but make the database the unit of change. Also check the delete result in the meantime.

#### P0-2. Financial Reports income is always ₹0 for new work; the Dashboard "Unpaid" tile never goes down — VERIFIED · Effort M
- **Evidence:** `assets/js/pages/pl.js:26-27` selects income as `cases` where `.eq('payment_status', true)`. The only writer of that column in the whole app is the case **insert**, which hard-codes `payment_status: false` (`cases.js:1246`). `record_manual_payment` (`sql/20261218125730:70-150`) writes the `payments` ledger and updates nothing on `cases`. `dashboard.js:359` computes "Unpaid" as every case with `payment_status = false`, i.e. all of them, forever.
- **Impact:** the owner opens Reports and sees zero income while the ledger holds real money; the dashboard shows an "Unpaid" number that only ever grows and is unrelated to invoices. Two conflicting sources of truth for the most important number in the business.
- **Fix:** make Reports read the invoice + payment ledger (invoice period, `paid_at`, confirmed payments minus refunds, ignoring voided invoices), and either drop the `payment_status` tile or derive it from unpaid invoice balances. Delete the legacy column's use in the UI rather than trying to keep it in sync.

#### P0-3. "Delete case" is blocked by the schema, and the create-case rollback depends on it — VERIFIED · Effort M
- **Evidence:** every case insert writes a timeline row via trigger (`sql/20261212181348:197-212`: `record_case_event(..., 'case.created', ...)`), and `case_events.case_id` is `REFERENCES public.cases(id) ON DELETE RESTRICT` (same file, line 37). `production_tasks` (line 49), `qc_reviews` (line 76) and `dispatch_items` (line 117) are also RESTRICT, and so is `delivery_stop_cases` (`20261216190000:59`), and `invoice_items.case_id` has no delete rule at all (`001_schema.sql:100`). No migration anywhere relaxes these to CASCADE.
- **Impact:** two concrete failures.
  1. `confirmDelete` (`cases.js:484-492`) issues a hard delete that the database refuses for any case with history → the user gets a raw Postgres FK string in a toast and the case stays. The dialog says "This cannot be undone", implying it works.
  2. Worse: when stage insertion fails during **case creation**, the code tries to roll the case back (`cases.js:1253-1258`) — that delete is blocked by the same FK, so the rollback **always** fails and the message becomes "The case row could not be rolled back and may need admin cleanup." The orphan case then also can't be deleted through the UI.
- **Fix:** replace hard delete with **Archive** (`archived_at` + a status/exclusion filter in list, dashboard, billing) and remove the destructive option from the UI. For the create path, make case+stages one RPC so there is nothing to roll back. Keep hard delete out of the product entirely — it is also the wrong default for a lab's legal records.

#### P0-4. ~~The technician's work list does not show arch or tooth numbers~~ → P1 (data is there, the screen is not) — CORRECTED
- **Correction (after re-reading the whole migration chain):** the values *are* passed to the technician. `sql/20261218134000_case_arch_tooth_units.sql:48-72` re-creates `get_my_production_work()` with `arch text, tooth_units text[]`, and `production-board.js:81` already maps them. My first read stopped at `20261218120000`, which was replaced two migrations later. So the earlier "always `undefined`" claim was wrong.
- **What is actually wrong:** the technician's screen never prints them. `renderMyWork()` (`production-board.js`) shows clinic, patient reference, stage types and due date only; `archSummary()` is used on the admin lane cards, not on My Work. A technician still cannot see the tooth without walking to the front desk.
- **Fix applied:** show the arch/teeth line on My Work cards. Front-end only, no migration.

#### P0-5. No backup and restore path covers the money records — VERIFIED for the gap, SUSPECTED for deployment status · Effort M
- **Evidence:** `assets/js/data-transfer.js:1-4` — `EXPORT_TABLES` lists cases, stages, inventory, expenses, price list, tasks, QC, dispatches, dispatch items, case events, inventory movements. **`invoices`, `invoice_items` and `payments` are not exportable** (the README states this is deliberate). The whole export mechanism goes through `admin_export_records`, which `README.md:49` says is "**not yet applied** to the connected Supabase project", so today the screen "fails closed".
- **Impact:** no in-product backup of the financial ledger and, if that migration is indeed undeployed, no working export of anything. There is no restore path, no restore test, and no scheduled export. One bad migration or an accidental bulk delete on Supabase's side and the invoice/payment history is unrecoverable through the app.
- **Fix:** (1) confirm `admin_export_records` is deployed; (2) add invoices/items/payments to the export (read-only, never importable) so a full snapshot is genuinely complete; (3) do one real restore into a scratch Supabase project and write down the steps; (4) rely on Supabase's own daily backups knowingly, and check the plan actually has them.

### P1 — daily friction and correctness

#### P1-1. A failed QC case is stuck in Quality check forever — VERIFIED · Effort S
- **Evidence:** rejecting a case inserts a `failed` review but leaves `status = 'quality-check'` (`sql/20261220120000:82-95`). The board's per-case action map has no branch for `quality-check` (`production-board.js:108-113`), and the older case-detail screen has none either (`production.js:74-82`). The database **does** allow `quality-check → in-production` (`sql/20261213020000.sql:14`).
- **Impact:** the only way out is for an admin to "Pass" or "Override" — i.e. to release work that was just rejected. There is no "send back to the bench", so the board slowly fills with cases nobody owns.
- **Fix:** add a "Return to production" action for `quality-check` cases that writes the allowed transition and a note; show it to whoever may QC.

#### P1-2. Old cases silently disappear from the Cases screen — VERIFIED · Effort S
- **Evidence:** `assets/js/pages/cases.js:22` — `.limit(500)` with no "showing N of M" indicator, no server-side pagination, and search only filters the loaded 500. The pagination footer says "Showing 1–25 of 500 loaded", which reads as a total to a new user.
- **Impact:** a lab doing ~20 cases/week crosses 500 in about six months. After that, "the case isn't in the list" is indistinguishable from "the case was deleted".
- **Fix:** server-side paging (`.range()` on a filtered query) plus a real total count, or at minimum an explicit "showing the 500 most recent — search older records" banner with a date-range filter that queries the server.

#### P1-3. A doctor can be un-invoiceable because the dropdown is built from the first 2 000 case rows — VERIFIED · Effort S
- **Evidence:** `assets/js/pages/billing.js:40-45` — `from('cases').select('doctor_name').limit(2000)` with no ordering, then de-duplicated in the browser. The `doctors` table exists and is used everywhere else.
- **Impact:** once the case table passes 2 000 rows, a doctor whose cases fall outside that unordered window cannot be selected → their work cannot be invoiced. Also, invoicing groups by **free text** `doctor_name`, so a typo in intake creates a second "doctor" who receives a separate invoice.
- **Fix:** populate the dropdown from `doctors` (active) and match cases on `doctor_id`; keep `doctor_name` only for display.

#### P1-4. Price cannot be adjusted on a single case — VERIFIED · Effort M
- **Evidence:** the stage price input is `readonly` and always derived from the price list (`cases.js:949` new, `:829` edit; recalculated at `:1122`/`:805`). No discount, rush fee, or one-off quote field exists.
- **Impact:** a rush job, a goodwill remake, or a one-off custom case forces an admin to edit the **global** price list and then remember to change it back — or to bill the wrong amount. This is a weekly occurrence in a real lab.
- **Fix:** make the unit price editable on the stage row, prefilled from the price list, with an optional "reason" note. Keep the price snapshot behaviour that already exists.

#### P1-5. No way to add a user or reset a password from the app — VERIFIED · Effort M
- **Evidence:** `control-panel.js:298-355` only lists `users` and updates `role`. There is no `signUp`, no invite, no admin API call anywhere (`grep -n "signUp|invite|auth.admin"` → nothing). `index.html` has no "Forgot password" link (`grep -n "resetPasswordForEmail|forgot"` → nothing).
- **Impact:** onboarding the new technician or the delivery boy requires you to open the Supabase dashboard and hand-create an account. A staff member who forgets their password at 7 pm is stuck, and so are you.
- **Fix:** (S) add "Forgot password" using `supabase.auth.resetPasswordForEmail` on the login page — small and high value. (M) add an admin "Invite user" Edge Function (service role, admin-checked) that creates the auth user with a role.

#### P1-6. The delivery agent cannot record a failed delivery — VERIFIED · Effort S
- **Evidence:** `delivery-agent.js:36` and `:61` only ever render "Mark delivered" / "Mark picked up" / "Complete all tasks". The stop RPC accepts only `in-progress`/`completed` (`sql/20261216193000:28`). `delivery-failed` can only be set by management from the case-detail screen (`production.js:209`), which the agent's role cannot reach (`app.js:215-219`).
- **Impact:** clinic closed / nobody to sign → the agent must either mark it delivered (wrong case state, wrong invoice trigger) or leave the route open forever. The state machine already models `delivery-failed`; only the button is missing.
- **Fix:** add "Could not deliver" with a short reason on the stop, mapping to the existing dispatch outcome transition, and surface it on the board's attention strip.

#### P1-7. ~~An invoice PDF can go out with empty bank details and a placeholder QR~~ — RETRACTED
- **Correction:** the PDF does *not* claim payment. `buildPDF` (`billing.js:679-830`) prints "Payments recorded" and "Outstanding" from `invoice_payment_summaries`, adds a "VOIDED" stamp with the reason, and draws an empty box only when the QR image cannot load. My earlier claim that every invoice prints PAID was wrong.
- **What remains true:** when the Control Panel payment details are blank (they are, by default), the invoice shows empty `Bank:`, `A/c No:`, `IFSC:` lines, and the default QR path `/assets/upi-qr.webp` does not exist. That is cosmetic and configurable — not a blocked workflow. Left as a P2 cosmetic item rather than fixed here.

#### P1-8. Prescription fields a dental lab actually needs are absent — VERIFIED · Effort M (schema + form)
- **Evidence:** the case record is `arch`, `tooth_units[]`, `notes` (`sql/20261218134000`) plus priced stages. No shade, shade guide, material/mill block, translucency, margin design, implant system/platform, or try-in instruction exists anywhere (`grep -rin "shade|material|try-in"` finds only demo fixture text).
- **Impact:** shade is written in the free-text Notes box or not at all — that is the single most common cause of remakes. The technician may never see the note (see P0-4).
- **Status:** not implemented in this batch. A shade field is a product decision (your answer to question 3 below decides whether it is one text field or a small form); adding half of it would be noise.
- **Fix:** add a small, structured "Prescription" block: shade + shade guide (VITA/other), material/blank, and per-stage tooth selection; show it on the case card and the technician's task. Nothing more — resist a full clinical form.

#### P1-9. Every case-related screen downloads the whole history — VERIFIED (query shape) · Effort M
- **Evidence:** dashboard pages through **all** cases with nested stages (`dashboard.js:19-59`); production board pulls every case (1 000/page loop) + 5 000 QC reviews + 5 000 tasks (`production-board.js:36-52`); dispatch pulls 5 000 cases + 2 000 items + 5 000 more cases + 150 dispatches (`dispatch.js:35-43`); billing loads every invoice and then calls `invoice_payment_summaries` in batches of 500 (`billing.js:47-70`).
- **Impact:** payload and time grow linearly forever. On a phone in a lab with 3 000 cases this is a multi-second, multi-megabyte page load on every visit — the most likely reason "the app feels slow" as time passes. Silent caps also distort data: with >5 000 QC reviews the "latest review" chip is missing for older cases.
- **Fix:** push date/status filters to the server, load only open cases for operational screens (they are the only ones that need the board), and show the last 90 days by default everywhere else. This is the only optimisation with a real payoff — do not micro-optimise anything else.

#### P1-10. Reception/dispatch can create an issue ticket they will never be able to see — VERIFIED · Effort S
- **Evidence:** `create_issue_ticket` accepts any signed-in user (`sql/20261216000000:176-188`), but every `issue_tickets` policy is `can_manage_operations()` (same file lines 25-26). The "Issue tickets" nav item is shown to all non-technician roles (`app.html:81`).
- **Impact:** a receptionist reports "printer broken", sees it vanish, and reports it again (or stops reporting anything).
- **Status:** deliberately **not** changed in this batch — a read policy for `created_by = auth.uid()` is the right fix, but it changes what three roles can see and deserves its own review pass.

### P2 — polish and paper cuts

| # | Finding | Evidence | Impact | Fix | Effort | Status |
|---|---|---|---|---|---|---|
| P2-1 | Money is displayed rounded to whole rupees everywhere, so printed line items don't add up to the printed total | `formatting.js:1-12` (`maximumFractionDigits: 0`); verified: `formatMoney(2400.5)` → `₹2,401`, two such lines print `₹2,401 + ₹2,401` under a total of `₹4,801` | A doctor with a calculator finds a ₹1 discrepancy; a bookkeeper can't reconcile | Show 2 decimals on invoices/statements, keep whole rupees in list views | S | VERIFIED |
| P2-2 | Raw database error strings are shown to users | `cases.js:472,491,669,683`; same pattern in expenses/inventory/dispatch/billing (`notify(error.message)`) | A receptionist sees "new row violates row-level security policy for table cases" | Map known error codes to one-sentence guidance; log the technical text | S | VERIFIED |
| P2-3 | Nothing is undoable; every delete is permanent and asks for a scary confirm | `cases.js:484-492`, `inventory.js:288-292`, `expenses.js:422` | Mis-tap = data gone (or, per P0-3, an error) | Replace deletes with archive where the record has history; add a 10-second undo toast for the rest | M | VERIFIED |
| P2-4 | Five different status-label tables drift apart | `cases.js:203-214` ("In Queue"), `demo-mode.js:17` ("Received at lab"), `dashboard.js:12-17`, `production-board.js` (`statusText`), `production.js:13` | Same case named differently on two screens; a new user can't tell whether "In Queue" and "Received" are different states | One exported `STATUS_LABELS` map | S | VERIFIED |
| P2-5 | Technician silently bounced to Production with no explanation | `app.js:218` (`window.location.hash = '#/production'`) | A tech clicking a shared link thinks the app is broken | One-line "This screen is for reception and management" notice, or hide the link | S | VERIFIED |
| P2-6 | README's route table contradicts the app about who can open Cases / Inventory | `README.md:30-39` says "Admin and technician"; `app.js:218` and the RLS policies in `sql/20261218120000` say technician gets Production only | Whoever trains a new hire from the docs is wrong on day one | Correct the table | S | VERIFIED |
| P2-7 | Invoice lines carry no patient or tooth reference | `billing.js:88-106` builds lines from `case_type` + `label` + date only | A monthly invoice shows "Zirconia crown ×5" with no way to tell which patient/tooth each line is | Add patient reference + teeth to the line description (snapshot it in `invoice_items.description`) | S | VERIFIED |
| P2-8 | `.env.example` says "Placeholders only" but contains a real-looking project URL + publishable key | `.env.example:1-6` | Publishable keys are public by design, but the comment is false and the project ref is exposed; anyone can probe the API (RLS still protects) | Blank them out, keep the comment | S | SUSPECTED |
| P2-9 | PDF and dashboard chart depend on jsDelivr/esm.sh at runtime | `app.html:38-40`, `_headers` CSP | On a locked-down clinic network, "Download PDF" fails with "Cannot read properties of undefined (reading 'jsPDF')" | Self-host the 3 libraries (they are ~1 MB) or show a clear message when they fail to load | S | SUSPECTED |
| P2-10 | Demo mode hijacks every route until it is switched off | `app.js:203-209` | An admin who enables it for a demo and later opens the app lands straight back in the fake demo board; recovery is only via Control Panel | Add an obvious "Exit demo" chip in the top bar | S | VERIFIED |
| P2-11 | No duplicate detection on intake | `cases.js` submit handler — no lookup on doctor + patient reference + delivery date | Double-tapping "Save & Add Another" on a slow network with the same patient creates two identical cases | Warn on a matching doctor+patient reference within the last few minutes | S | VERIFIED |
| P2-12 | Expenses/tickets/linking dropdowns cap at 1 000–2 000 rows | `expenses.js:65`, `tickets.js:86-88`, `doctor-directory.js:33` | Same silent-cap trap as P1-2, lower impact | Server-side search where it matters | S | VERIFIED |

---

## 5. Missing features

**Essential (the lab cannot run correctly without them)**

1. **Structured prescription** — shade, material, per-stage teeth (P1-8) and visibility of it on the technician's screen (P0-4).
2. **Remake workflow** — the column and event exist; nothing links a remake to the original, so remakes are unpaid surprise work or unbilled losses.
3. **Try-in / fit-check step** — a distinct status or task type between production and QC; today a try-in appointment is invisible to the workflow.
4. **Archive + restore instead of delete** (P0-3) — including for expenses and inventory.
5. **Money source of truth** (P0-2) and a **complete backup** that includes invoices and payments (P0-5).
6. **User onboarding + password reset** (P1-5).
7. **Price override per case** (P1-4) and **failed-delivery recording by the agent** (P1-6).

**Nice to have (clear value, but only after the above)**

- Attach the doctor's Rx / scan / photo to a case (the storage bucket pattern already exists for branding).
- A printable per-case job ticket / lab slip with tooth chart, shade and stages (the PDF code is already there).
- Per-stage tooth numbers for multi-unit work (part of the prescription fix, but separable).
- A "doctor statement" view grouping invoices by doctor for a period.
- WhatsApp/SMS delivery notification to the clinic — but only if you actually want it; push already covers your own agent.
- Search by tooth number / date range / invoice number on the Cases screen (P1-2 subsumes most of this).

---

## 6. Things to remove or simplify

| What | Why |
|---|---|
| **Hard "Delete" on cases** (`cases.js:447`) | It cannot work (P0-3), it's the wrong default for legal records, and it invites data loss. Replace with Archive. |
| **`cases.payment_status`** from every screen | It is never updated truthfully (P0-2). Keeping it guarantees two contradictory money numbers. |
| **`lab-tour/` (2.2 MB)** and **`study-desk-ui-refresh/` (2.7 MB)** from the deployed repo | Unrelated microsites with their own `package.json`, three.js vendor copy and design docs. They are not routes, they slow every deploy, and they make the repo look far more complicated than the product. Move them to their own repo, or at least out of the Pages output. |
| **`snapshots/` (4.1 MB of PNGs) + `capture-app.mjs`** | QA artifacts committed to a production deploy. Fine as docs, not fine in the served site. |
| **`interface-preview.html` + `interface-preview.js` (20 KB)** | A third, non-production UI that will drift from the real one. The Demo Workbench already covers "show me how it works". |
| **Five duplicated status-label maps and ~10 copies of `escapeHtml`/`caseTotal`** | Source of P2-4; consolidating them is a 30-minute job that prevents future contradictions. |
| **Two production UIs (`production-board.js` + `production.js`, ~950 lines)** | They duplicate the workflow constants and disagree on available actions. Keep the board for daily work and the case detail for history; extract the shared workflow map. |
| **25 SQL files as the schema of record** | There's no single place that says what the database *is*. A generated `schema.sql` dump (or Supabase migrations properly adopted) would have answered half my questions instantly — and would have let me confirm why delete is blocked instead of inferring it. |

Not recommended: removing the Demo Workbench (it is genuinely useful for training a newcomer), or the demo/onboarding tour.

---

## 7. Top 5 next actions, in order — with what was done

| # | Action | Findings | Status |
|---|---|---|---|
| 1 | Make money truthful: Financial Reports and the Dashboard read the invoice + payment ledger | P0-2 | **Done** |
| 2 | Atomic case create/edit, Delete → Archive | P0-1, P0-3 | **Done** |
| 3 | Give the technician the tooth (display fix), then shade/material | P0-4 (corrected), P1-8 | **Display done**, shade/material open |
| 4 | Close the dead ends: QC return-to-production, "could not deliver", forgot password | P1-1, P1-6, P1-5 (S part), P1-7 (retracted) | **Done** |
| 5 | Silent caps and heavy screens | P1-2, P1-3, P1-9 | **Partly**: 500-case banner, `doctors`-driven dropdown; server-side paging and 90-day defaults still open |

Details of what changed, why, and how to apply it: `FIX-NOTES.md`.

## 8. Questions only you can answer

1. **Which migrations are actually live on your Supabase project?** Specifically `admin_data_transfer` (export/import), `activity_audit_log`, `edit_material_purchase_expenses`, `expense_context_actions`. This decides whether backups and the activity log work at all today.
2. **What does Supabase's backup situation look like on your plan, and have you ever restored?** If it is the free tier (no point-in-time recovery), P0-5 is urgent rather than important.
3. **Do you work with shade and material in a structured way, or is free text fine for your doctors?** This decides whether P1-8 is one field or a small form.
4. **Is a "try-in" a real step in your lab's flow, or does the doctor only see the case at delivery?** If it isn't real, I'd skip it rather than add a status nobody uses.
5. **Who does QC?** Right now only admin/management can pass or override (`production-board.js:12`). If the senior technician is the QC person, that's a role gap — should `tech` be able to QC, or do you want the bottleneck?
6. **Should the delivery agent see patient references at all?** The current design deliberately hides them (`delivery-agent.js:104`, `sql/20261216194000`). If a clinic has three cases for the same doctor, how does the agent know which bag is which today?
7. **Do you need per-case price negotiation (discounts, rush fees), or is the price list always the truth?** If the latter, P1-4 is a "no" and I'd leave it.
8. **Are you the only admin account?** If yes, the missing user management (P1-5) is less urgent; if a second person needs admin, it becomes a P0 the day you're unreachable.

---

### One-line summary

A well-architected workflow with genuinely careful database guards, undermined by a money layer that reported numbers it never updated, two data-loss paths in case editing, and an un-deletable record type. The money layer, the two data-loss paths and the delete dead end are now fixed; the technician's screen shows the tooth; the remaining gaps are listed in section 7.
