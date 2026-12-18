# CARNIX Phase 2 — Production, quality control & logistics

**Status:** Phase 2 database foundation and initial `#/production` UI applied/implemented on 2026-12-12. Browser testing with real accounts and wider permissions remain outstanding. Existing case, billing, inventory, profile, settings, price-list, and Storage records were not rewritten or deleted.

## Why the implementation is incremental

Phase 2 depends on Phase 1's reliable case identity, status transitions, case-event history, authorization, and Case Workspace. Those broader Phase 1 exit criteria are not yet met. The user explicitly directed that work proceed directly on CARNIX `main`, accepting the risk of making changes without a separate staging target. The database foundation below was therefore applied additively; it does not resolve the older migration-history gap, backup/restore readiness, or account-based authorization testing.

This document records the implementation and remaining requirements. It is not a claim that the full user workflow is already available in the app.

## Deployed database foundation — 2026-12-12

Seven Supabase migrations were created and applied to CARNIX `main`:

- `20261212181348` — `phase2_operational_foundation_20261212`, mirrored at [`../sql/20261212181348_phase2_operational_foundation.sql`](../sql/20261212181348_phase2_operational_foundation.sql).
- `20261212181508` — `phase2_privilege_tightening_20261212`, mirrored at [`../sql/20261212181508_phase2_privilege_tightening.sql`](../sql/20261212181508_phase2_privilege_tightening.sql).
- `20261212181815` — `phase2_workflow_rpcs_20261212`, mirrored at [`../sql/20261212181815_phase2_workflow_rpcs.sql`](../sql/20261212181815_phase2_workflow_rpcs.sql).
- `20261212182115` — `phase2_state_guardrails_20261212`, mirrored at [`../sql/20261212182115_phase2_state_guardrails.sql`](../sql/20261212182115_phase2_state_guardrails.sql).
- `20261212182413` — `phase2_atomic_dispatch_updates_20261212`, mirrored at [`../sql/20261212182413_phase2_dispatch_workflow.sql`](../sql/20261212182413_phase2_dispatch_workflow.sql).
- `20261212183021` — `phase2_dispatch_legacy_guard_20261212`, mirrored at [`../sql/20261212183021_phase2_dispatch_legacy_guard.sql`](../sql/20261212183021_phase2_dispatch_legacy_guard.sql); prevents direct `in-queue` to `delivered` transitions that bypass dispatch evidence.
- `20261212183055` — `phase2_returned_case_transition_20261212`, mirrored at [`../sql/20261212183055_phase2_returned_case_transition.sql`](../sql/20261212183055_phase2_returned_case_transition.sql); fixes the atomic returned-dispatch case transition.

The foundation adds `case_events`, `production_tasks`, `qc_reviews`, `dispatches`, and `dispatch_items`; a nullable `cases.remake_of_case_id`; and the new workflow status values. Existing statuses and rows were preserved; no historical status, actor, QC result, or delivery was inferred. Event history starts from deployment onward. Database rules require QC pass before a case becomes dispatch-ready or enters a dispatch, prevent adding a case to more than one active dispatch, validate status transitions, require reasons for failed/review QC, and retain task/QC/dispatch events. Legacy `in-queue`, `delivered`, and `complete` values remain valid for existing records; new delivered status changes require a dispatch outcome.

RLS is enabled on all five new tables. Case events are read-only to authenticated users; QC reviews are read-only directly and submitted through `submit_qc_review`; task removal is admin-only; dispatch and item creation goes through `create_dispatch`, and status/outcome changes go through `update_dispatch_workflow`, with direct dispatch/item update grants revoked and no client delete policy. Authenticated users can still edit task details/status broadly; those rights have not been checked with separate real admin and technician accounts. `submit_qc_review` updates QC and case workflow in one transaction; `create_dispatch` creates the parent and its items atomically; `update_dispatch_workflow` atomically synchronizes dispatch, item, and case outcomes. The existing case and case-stage policies also remain broader than the intended role model.

Rollback-only smoke tests under synthetic authenticated JWT claims exercised task creation/progression and database timestamps, QC pass, a two-case dispatch, delivery, failed/returned dispatches, and the transactional RPC path from `in-queue` through QC to final case outcomes. They observed expected case events and confirmed the direct queued-to-delivered shortcut is rejected; all tests were rolled back. These are synthetic-claim checks, not signed-in account tests. Existing row counts afterward remained: 2 cases, 3 stages, 1 invoice, 2 invoice items, 1 expense, 2 inventory rows, 2 user profiles, 9 price-list entries, 1 settings row, and 1 Storage object. No customer contents or Storage object contents were read.

The authenticated `#/production` screen presents four operational queues and links into the retained case detail workspace for task notes, QC checklist, timeline, and history; case stages remain billable line items, not production tasks. QC can be submitted through `submit_qc_review`. A separate Admin/Management override RPC requires a reason, records an `overridden` review and case event, and only permits dispatch readiness when the latest review is passed or overridden. Technicians may move finished work into Quality check but cannot bypass review or invoke the override. The initial Production board and QC guard migrations are mirrored in [`../sql/20261216195649_admin_management_qc_override_and_production_lane.sql`](../sql/20261216195649_admin_management_qc_override_and_production_lane.sql), [`../sql/20261216195721_qc_override_latest_review_guard.sql`](../sql/20261216195721_qc_override_latest_review_guard.sql), and [`../sql/20261216195931_technician_qc_required_before_dispatch_ready.sql`](../sql/20261216195931_technician_qc_required_before_dispatch_ready.sql); all three were applied to the connected Supabase project on 2026-12-16. The follow-up [`../sql/20261216201618_qc_trigger_guard_and_bulk_production_actions.sql`](../sql/20261216201618_qc_trigger_guard_and_bulk_production_actions.sql) fixes a generic QC trigger dereferencing a case-only field and adds an atomic, permission-checked batch transition RPC for Start production / Send to Quality check; it was applied on 2026-12-17. Versioned checklist templates are now implemented and deployed. The assignment, QC-template, and nested tray-guard migrations were applied to the connected CARNIX `main` project as Supabase migration versions `20261218095013`, `20261218095025`, and `20261218101002`. Rollback-only checks passed for Management listing/assignment, Technician updates to an assigned task's status/reason, and rejection of title edits and unassigned-task updates. These used synthetic JWT claims, not an actual browser session. The Technician profile was created by converting an existing Delivery Agent profile; one `assigned` delivery run remains linked to that account and there are no other Delivery Agent profiles, so its route access is now unavailable until reassigned. Browser testing, private evidence upload policies, backup/restore verification, and full migration-history reconstruction remain outstanding.

## Phase 2 goal and scope

Digitize how work moves through production, quality review, and manual dispatch without conflating three separate concepts:

- **Billable stages** (`case_stages`) describe work/charges on a case.
- **Production tasks** describe operational steps and may move independently while a case remains `in-production`.
- **Case workflow status** describes the overall lifecycle and must have validated transitions and history.

Start with manual dispatch records. Do not build courier maps or claim live tracking unless the actual courier and a reliable tracking API have been confirmed.

## Implemented model and follow-on design

The core operational tables, constraints, transactional workflow functions, and state guardrails below are deployed in the five migrations above. These details distinguish what exists in SQL from UI features and extensions that remain to be built.

### Production tasks

`production_tasks` is a durable record beneath a case. Its current fields include task title/instructions, position, state, optional assigned user, blocked reason, start/completion timestamps, creator, and timestamps. State is constrained to `pending`, `in-progress`, `blocked`, or `completed`; blocked tasks need a reason and completed tasks need a completion timestamp. Task changes append case events.

Task templates/admin-defined task sets are not implemented yet. The initial production board is at `#/production`; database triggers enforce task-state transitions, assign start/completion timestamps, and preserve task identity/creator history.

A case can remain `in-production` while several tasks are independently pending, active, blocked, or complete. `case_stages` must not be repurposed for these task states because it stores billable quantities and saved prices.

### Quality control

`qc_reviews` stores a case, overall result (`passed`, `failed`, or `requires-review`), immutable JSON checklist snapshot, reason, reviewer, and review timestamp. Each checklist result must have a label and a `pass`, `fail`, or `not-applicable` result. A failed checklist item cannot be submitted as passed; failed/review outcomes require a reason. Reviews are submitted through `submit_qc_review` and append a case event; direct client inserts, updates, and deletes are not granted.

Admin/Management can configure versioned QC checklist templates by case type; no clinical checks are seeded or assumed. Reviews prefill applicable checks and snapshot each template's case type and version alongside the result, so later edits do not rewrite prior reviews. Cases without a matching template retain a manual-check path; the project currently has no templates configured. Per-item note/evidence fields and a remake-creation UI remain future work. The latest review must be passed or recorded through the Admin/Management-only override before a case can become dispatch-ready or be added to a dispatch. A remake relationship is a nullable `cases.remake_of_case_id` reference. No staging branch was available for the deployed migrations; rollback-only permission checks passed, but signed-in browser tests remain outstanding.

### Dispatches and delivery outcomes

`dispatches` is the parent run record; `dispatch_items` attaches multiple cases and stores per-case outcome, recipient, optional proof-object path, and note. The parent stores reference, destination, method, courier, status, tracking reference, handover person/user, dispatch/delivery times, and note. Allowed parent states are `preparing`, `dispatched`, `in-transit`, `delivered`, `delivery-failed`, and `returned`.

Database triggers require a QC-passed `ready-for-dispatch` case before adding it to a run, enforce valid parent/item transitions, and prevent one case from belonging to multiple active dispatches. The `update_dispatch_workflow` RPC atomically updates the dispatch, per-case outcomes, and case workflow states; changes append case events. The production board lists dispatches and their case outcomes, but there is no separate dispatch-detail route, printable manifest, or evidence upload/policy yet. `in-transit` is a manual recorded status only; it does not imply live courier tracking.

### Cross-cutting history and permissions

- New case status/remake-link, task, QC, and dispatch actions append actor/time/type/payload events in `case_events`. No pre-deployment history is backfilled.
- Database triggers enforce workflow transitions, QC eligibility, and one-active-dispatch-per-case; the browser UI is not the security boundary.
- Authenticated users can currently read/insert/update production tasks and dispatch records/items; only admins may delete tasks. QC is read/insert only. This is a provisional role policy, not a completed admin/technician authorization design.
- The override flow is restricted to Admin and Management, requires a substantive reason, and is recorded as an `overridden` QC review plus case event. Actual admin and technician accounts still need direct API tests.
- `proof_object_path` is only a reference field; private evidence upload policies and object ownership checks are not implemented.
- Payment status remains separate from production, QC, and dispatch states.

## Screen flow and phone workflow

1. **Production board:** filter by queue, task state, assignee, due date, and blocked reason; clearly separate unassigned work.
2. **Case Workspace:** show next incomplete task, assigned technician, QC state, event timeline, and the next allowed action.
3. **QC review:** large touch targets, short checklist items, clear failed/review outcome, required reason capture, and confirmation for an override.
4. **Dispatch queue:** only QC-cleared `ready-for-dispatch` cases; show clinic/destination and selection status.
5. **Create dispatch:** select multiple eligible cases for one run; confirm destination, method, courier/handover person, and handover time.
6. **Dispatch detail/history:** record dispatch, delivery confirmation, failure, return, or correction while retaining prior events; provide a printable manifest if useful.

The screens must remain usable on a phone with intermittent connectivity, but must not imply that offline changes are saved. Avoid a fake map, fabricated ETA, or false “live tracking” indicator. The Cases mobile list now shows a saved patient/case reference under the clinic name when present, matching the existing desktop identification cue; values are HTML-escaped and long references wrap instead of displacing the row actions. This is a presentation-only improvement with no schema or workflow changes.

## Remaining migration and rollout requirements

Before applying additional workflow or production migrations:

1. Finish Phase 1 schema/history reconciliation and confirm stable case identity/status/event model.
2. Recover trusted live migration definitions and reconcile them with the current database; do not invent sequence numbers or edit applied migrations.
3. Identify Production, Preview, and a staging environment. Verify a recent database and Storage backup plus a tested restore procedure.
4. Define data mappings only from verified legacy records; do not infer QC pass, delivery proof, actor, or dispatch time from old statuses.
5. For any additional tables, RPCs, or policy changes, preserve the deployed additive schema and all case, stage, invoice, and payment history.
6. Prefer staging and test with representative admin/technician accounts and fictional fixtures. The initial foundation was applied directly to `main` at the user's explicit direction; that does not count as staging or real-account authorization testing.
7. Before any further production migration, review the exact SQL, establish a backup/restore path where available, apply once, and verify schema, permissions, event history, and phone workflows.

## Phase 2 acceptance criteria

- Production tasks have independent state, assignee, timestamps, and preserved change history.
- QC checklist results identify reviewer/time and retain failures, reasons, and authorized overrides.
- A case cannot be dispatched before the required workflow/QC state.
- One manual dispatch can contain multiple cases; a case cannot appear in multiple active dispatches.
- Dispatch and delivery can record handover, outcome, and supporting reference without a courier API.
- Failed/returned dispatches are resolved without erasing earlier events.
- Case event history reflects task, QC, dispatch, and delivery changes consistently.
- Admin/technician authorization works by direct API tests, not merely UI gating.
- Existing invoice, case-stage price, and payment history remains intact; narrow-screen workflows are verified.

## Immediate next completion step

Run the `#/production` workflow through desktop and phone browser checks with separate admin and technician sessions. The database smoke tests used synthetic JWT claims (including a rollback-only technician-role simulation), not actual signed-in accounts. Fix any issues found, confirm the UI and database agree on each transition, and then review whether checklist templates, private evidence uploads, and a printable manifest are needed. Continue recovering the older migration history and backup/restore path before further production schema changes.
