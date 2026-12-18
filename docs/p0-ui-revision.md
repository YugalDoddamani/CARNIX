# CARNIX UI/UX revision — implementation notes

This document summarizes the P0 fixes, P1 workflow refinements, and P2 page passes currently in the active UI/UX revision.

## P0 — money, navigation, and finance basics

- A shared `formatMoney()` uses Indian currency grouping and rounds presentation to whole rupees. A locally served Noto Sans Devanagari Latin-ext font subset supplies U+20B9 where the primary Latin font lacks the rupee glyph. The font license is included beside the asset. Invoice PDFs embed a small licensed font subset in amount columns; if it cannot be loaded, PDFs use ASCII `Rs.` while retaining Indian grouping and whole-rupee presentation.
- Sidebar navigation is a bounded, independently scrollable flex item; the brand and signed-in user block stay pinned outside its scroll area.
- Expenses has a visible Month label and an “All months” selector populated from available expense months, replacing the blank native month-field segments.
- Financial reports render Chart.js in local snapshots, show explicit no-data or unavailable-library feedback, and put the monthly table in a minimum-width, keyboard-focusable horizontal scroller with a mobile hint.

## P1 — case entry, production, and dispatch

- Kept received date, delivery estimate, doctor, and billable stage flow in the primary Case Entry path. Moved patient/case reference, optional tray assignment, and notes into a labelled, keyboard-operable disclosure.
- Placed the role-gated “Add new doctor” action directly under the doctor selector. Adding another billable stage moves focus to its case-type selector; the remove control has an explicit accessible name.
- Production board lanes use page scrolling rather than nested lane scrolling on narrow screens. Mobile actions, batch selection, and technician selectors have larger touch targets.
- Dispatch wizard step summaries reorganize on mobile, expose visible focus, and enlarge case-selection and route-action targets.
- These changes preserve existing role checks, case/production/dispatch state transitions, and database operations.

## P2 — Overview and Cases

- Overview upcoming and past-due rows now show patient/case references alongside work type. Follow-up cards size to their own content so an empty card no longer stretches to match a longer list.
- Cases search includes stage labels in addition to doctors, patient references, and case types. Filter chips expose pressed state; search has a descriptive accessible name; empty-list and filtered-empty states differ, with a one-action clear-filter control.

## P2 — Doctor directory and invoices

- Doctor create and per-profile edit forms are collapsed by default. The saved clinic list can be searched by doctor code/name, clinic, and address, with an accessible name and a no-results message.
- Invoice preview now rejects reversed date ranges, announces loading state to assistive technology, and ignores stale responses when users change the doctor or dates during a request. Existing preview, save, and PDF actions remain disabled until valid matching line items load.

## P2 — Expenses, Financial Reports, Control Panel

- Expenses now uses a readable month selector alongside category chips and search. Category chips expose their selected state, search is explicitly labelled, and no-data versus no-match states are distinct; filtered results can be reset in one action.
- Financial Reports keep the monthly chart meaningful when there is no data or Chart.js is unavailable; the monthly table remains horizontally reachable on narrow screens.
- Control Panel sections are semantic tabs with selected-state announcements, tab panels, and arrow/Home/End keyboard navigation.

## P2 — Issue tickets and deliveries

- Issue tickets support local search across ticket code, title, description, category, reporter, and linked record, plus a status filter. The inbox updates without reloading the ticket form, and a no-match state can reset both filters.
- Delivery-agent stop actions now have accessible names that identify the clinic and whether the action starts/completes a delivery or pickup. Existing stop-level privacy boundaries and route state transitions are unchanged.

## Verification notes and limitations

- The tests use fictional fixtures where applicable. Browser snapshots do not verify live data, production role permissions, or connectivity to deployed services.
- The snapshot harness loads a local Chart.js bundle so a blank chart caused only by an omitted third-party script is not mistaken for a product failure. Finance chart rendering was reviewed with fixture data.
- A real desktop browser and physical phone are still needed for final hardware-specific rupee-glyph and touch confirmation; emulated desktop/mobile snapshots and browser checks are not a substitute. Do not use fixture amounts as business data.
