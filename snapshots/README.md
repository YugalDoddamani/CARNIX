# CARNIX interface snapshots

These are local browser previews made with fictional fixtures only. They are design/QA artifacts, not screenshots of production records or Supabase data. Existing screenshots are retained for historical comparison.

## Sample-only interface prototype

The original PNGs capture the Dashboard and Cases concept in `interface-preview.html`.

| View | Size | Snapshot |
|---|---:|---|
| Desktop dashboard | 1440 × 1000 | `desktop-dashboard.png` |
| Desktop cases | 1440 × 1000 | `desktop-cases.png` |
| Mobile dashboard | 390 × 844 | `mobile-dashboard.png` |
| Mobile cases | 390 × 844 | `mobile-cases.png` |

## Application route snapshots

`page-<route>-desktop.png` and `page-<route>-mobile.png` capture the real application shell after its local mock sign-in, with a mocked Supabase client and fictional fixture records. The login page is captured separately. Requests never use a production Supabase project/account. These are viewport screenshots (not full-page scroll captures), rendered at device scale 1 with the light theme.

Captured screens: Login, Overview, Cases, Case entry, Production, Dispatch planning, My deliveries, Doctor directory, Issue tickets, Invoices, Expenses, Financial Reports, Inventory, Price List, Control Panel, Import & Export, Activity log, and Demo Workbench. The delivery-agent route uses a fixture delivery-agent role; other operational/admin routes use a fixture admin role. The mobile Page guide is collapsed to keep the actual page content visible.

To regenerate them, start a static server from the repository root (for example, `python3 -m http.server 4173 --bind 0.0.0.0`), install the capture-only browser dependencies outside the repository, then run:

```sh
npm install --prefix /tmp/lab-tour-browser puppeteer-core @sparticuz/chromium chart.js@4.4.1
node snapshots/capture-app.mjs http://127.0.0.1:4173/
```

The script serves the pinned Chart.js bundle locally so financial-report chart captures exercise the real renderer instead of silently blanking that dependency. It writes only into this folder. Its mocks and fixtures are intentionally for visual review and do not simulate database authorization or prove production behavior.

## Earlier application dashboard captures

These files render the actual application shell and Dashboard module with local mocked Supabase data. No production account or Supabase data was used.

| View | Size | Snapshot |
|---|---:|---|
| Desktop application dashboard | 1440 × 1000 | `app-dashboard-desktop.png` |
| Mobile application dashboard | 390 × 844 | `app-dashboard-mobile.png` |
| Mobile dashboard at Recent cases | 390 × 844 | `app-dashboard-mobile-recent.png` |
