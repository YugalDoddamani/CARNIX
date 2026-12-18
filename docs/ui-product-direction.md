# Product UX direction — desktop-first, phone-complete

Captured from the product owner for upcoming UI passes:

- Every workflow must be designed for desktop and mobile together. Desktop is the primary working environment and deserves a complete, deliberate layout; mobile remains a first-class responsive workflow, not a reduced afterthought.
- Use a consistent right-side detail panel for secondary or contextual work instead of expanding the primary page into a long form. Examples include editing a selected record, viewing extra information, and other follow-up actions. The panel should preserve context in the main list and be keyboard/touch accessible.
- **Dispatch planning:** optimize the desktop planning canvas first while preserving a usable mobile flow. Use the right-side panel for additional stop/batch details and related actions when needed. The user prefers the dispatch workflow shown as vertical task columns rather than a horizontal accordion; keep production UI unchanged unless separately requested. Delivery-agent assignments should be active immediately, with individual task completion and a confirmed complete-all action; do not require a separate “Start” action. Keep the agent UI clean and consistent with the production workspace.
- **Doctor directory:** the default view is a concise searchable list of all doctors. Selecting a doctor opens the right-side panel for profile details, editing, and additional tasks. Keep creation/edit controls out of the main list unless a task is explicitly promoted to the primary action.

## Application navigation cleanup — current UI pass

- Removed the decorative sidebar group label “Case workflow” and the top-bar eyebrow “CARNIX / LAB OPERATIONS”.
- Kept meaningful destination labels and controls (Overview, Cases, Production, Finance, Refresh, and page title), routes, and access controls intact.
- Browser/device visual verification remains outstanding.

## Payments direction

- Do not integrate a payment provider for now. The lab will receive payment directly (cash or bank transfer) and staff will record it manually in the invoice ledger. There are no provider credentials or online checkout/webhook flows in scope at this time.

These are product constraints for upcoming passes. They do not authorize changing roles, case business rules, or unrelated database behavior by themselves.
