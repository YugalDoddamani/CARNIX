# CARNIX Phase 2 — Production, quality control & logistics

**Status:** Phase 2 kickoff/design only. Read-only live schema check completed on 2026-12-12; no Phase 2 schema or workflow has been implemented.

## Why this starts with design, not a dispatch button

Phase 2 depends on Phase 1's reliable case identity, status transitions, case-event history, authorization, and Case Workspace. Those Phase 1 exit criteria are not yet met. The live CARNIX schema currently has `cases` and billable `case_stages`, but no production task, QC, remake, dispatch, dispatch-item, or case-event tables. The live `cases.status` constraint only accepts `in-queue`, `delivered`, and `complete`; it does not accept `quality-check`, `ready-for-dispatch`, or `dispatched`.

Supabase branch enumeration showed only the default `main` branch; no staging branch was visible. The migration listing was empty, tracked migrations do not reproduce the live schema, and no backup/restore readiness has been verified. **Do not implement database mutations or attempt a production workflow migration until these gates are resolved.**

This document defines the safe design boundary and acceptance requirements for Phase 2. It is not executable SQL, a migration, or production approval.

## Phase 2 goal and scope

Digitize how work moves through production, quality review, and manual dispatch without conflating three separate concepts:

- **Billable stages** (`case_stages`) describe work/charges on a case.
- **Production tasks** describe operational steps and may move independently while a case remains `in-production`.
- **Case workflow status** describes the overall lifecycle and must have validated transitions and history.

Start with manual dispatch records. Do not build courier maps or claim live tracking unless the actual courier and a reliable tracking API have been confirmed.

## Proposed model, subject to Phase 1 reconciliation

Names and exact columns are proposals, not a committed schema.

### Production tasks

A task is a durable record beneath a case, created from an approved template or an admin-defined task set. Suggested fields include:

- Case reference and stable task identifier/position.
- Task name, instructions, and optional task-template reference.
- State: `pending`, `in-progress`, `blocked`, or `completed`.
- Optional assignee; reassignments must create history.
- Start/completion timestamps, actor references, and optional note.
- Block reason when blocked; completion corrections must not erase prior events.

A case can remain `in-production` while several tasks are independently pending, active, blocked, or complete. `case_stages` must not be repurposed for these task states because it stores billable quantities and saved prices.

### Quality control

QC should be a review record with checklist results, not just a Boolean on `cases`:

- Checklist/template by configurable case type, versioned so later checklist edits do not rewrite completed reviews.
- Per-item pass/fail/not-applicable result and optional note.
- Overall result: `passed`, `failed`, or `requires-review`.
- Reviewer and review timestamp.
- Required failure/review reason and optional evidence attachment reference.
- Authorized override actor, timestamp, and mandatory reason if an override is permitted.

A case with failed or unresolved QC cannot enter `ready-for-dispatch` unless a separately authorized, explicitly recorded override policy allows it. A remake is linked to the original work; it must not silently overwrite the original case, checklist, or invoice history.

### Dispatches and delivery outcomes

Use a parent `dispatches` record and a join table such as `dispatch_items`, so one courier run can include several cases. A dispatch record should capture the actual handover rather than infer it from a case status:

- Stable dispatch reference, destination/clinic, method, courier/person, and notes.
- Status: `preparing`, `dispatched`, `in-transit` only when useful tracking exists, `delivered`, `delivery-failed`, or `returned`.
- Handover/dispatch timestamp and handover person; distinguish a staff user from an external courier/recipient if necessary.
- Optional tracking reference/URL, recipient, proof-of-delivery reference, and delivery note.
- Per-case dispatch items with their own outcome where a multi-case run has mixed results.

Enforce that a case can belong to only one active dispatch at a time. A failed/returned delivery must be resolved with a new event/state transition while retaining the original dispatch record and audit trail. Never delete and recreate delivery history to correct it.

### Cross-cutting history and permissions

- Each production, QC, remake, dispatch, delivery, assignment, and status action needs actor, timestamp, type, and optional note/reason in durable history.
- Database constraints/RPCs or trusted server-side operations must enforce eligible transitions and prevent dispatch before required QC. UI hiding is not enforcement.
- Admin-only overrides, corrections, and reassignments need server-side authorization and an audit reason.
- Technicians should only have the operational rights defined by the reviewed role model; verify direct API access with staging accounts.
- Attachments should use private-by-default storage policies scoped to the right case/roles; public URLs should not expose case or patient details.
- Keep payment status separate from production, QC, and dispatch states.

## Screen flow and phone workflow

1. **Production board:** filter by queue, task state, assignee, due date, and blocked reason; clearly separate unassigned work.
2. **Case Workspace:** show next incomplete task, assigned technician, QC state, event timeline, and the next allowed action.
3. **QC review:** large touch targets, short checklist items, clear failed/review outcome, required reason capture, and confirmation for an override.
4. **Dispatch queue:** only QC-cleared `ready-for-dispatch` cases; show clinic/destination and selection status.
5. **Create dispatch:** select multiple eligible cases for one run; confirm destination, method, courier/handover person, and handover time.
6. **Dispatch detail/history:** record dispatch, delivery confirmation, failure, return, or correction while retaining prior events; provide a printable manifest if useful.

The screens must remain usable on a phone with intermittent connectivity, but must not imply that offline changes are saved. Avoid a fake map, fabricated ETA, or false “live tracking” indicator.

## Migration and rollout requirements

Before writing a Phase 2 migration proposal:

1. Finish Phase 1 schema/history reconciliation and confirm stable case identity/status/event model.
2. Recover trusted live migration definitions and reconcile them with the current database; do not invent sequence numbers or edit applied migrations.
3. Identify Production, Preview, and a staging environment. Verify a recent database and Storage backup plus a tested restore procedure.
4. Define data mappings only from verified legacy records; do not infer QC pass, delivery proof, actor, or dispatch time from old statuses.
5. Design additive/backwards-compatible task/QC/dispatch tables, constraints, indexes, RLS, and transactional RPCs; preserve case, stage, invoice, and payment history.
6. Apply and test only on staging first, with representative admin/technician accounts and fictional or approved test fixtures.
7. Obtain explicit approval before any production migration; take the approved backup, apply once, and verify schema, permissions, event history, and phone workflows.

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

## Immediate next safe action

Continue Phase 1's prerequisites: recover migration provenance, identify a staging target and backup/restore path, and complete case/event authorization design. Phase 2 can advance into implementation only after those prerequisites allow realistic, reversible staging tests.
