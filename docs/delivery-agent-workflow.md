# Delivery Agent workflow

## Assignment flow

- Management, Admin, or Dispatcher plans a selected date from cases packed in open (`preparing`) trays.
- Cases appear under their clinic in the tray card. Managers can drag a clinic group to an agent or select it and use the agent’s Assign button. The route groups cases by clinic, and stops can be reordered manually.
- Each stop can contain a delivery task, a pickup task, or both. Separate routes let those tasks be split between agents, including when they visit the same clinic.
- Delivery Agents see only their assigned stops through `get_my_delivery_stops`; the route view intentionally excludes patient identifiers and case details.
- A Delivery Agent can mark each assigned task in progress and complete it. Completing a delivery updates linked cases to `delivered`.

## Push notifications

Push is sent by the Supabase Edge Function `delivery-push` when a manager assigns a route. The service worker shows a generic message and opens `#/delivery`; it does not include clinic or patient information in the notification payload.

The Supabase project needs these Edge Function secrets:

- `DELIVERY_VAPID_PUBLIC_KEY`
- `DELIVERY_VAPID_PRIVATE_KEY`
- `DELIVERY_VAPID_SUBJECT`

Delivery Agents must enable notifications on each device from their route page. Browsers and operating systems require explicit notification permission; iOS web push requires CARNIX to be installed to the Home Screen. If an agent has not enabled push or a provider rejects a push, the assignment remains saved and visible in the app.

## Clinic locations

Management/Admin maintain clinic addresses and optional latitude/longitude in Doctor Directory. Maps links use Google Maps URLs; no Maps API key or automatic route optimization is used. Stops can be reordered manually until route optimization is separately approved.
