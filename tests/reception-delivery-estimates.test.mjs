import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../assets/js/delivery-scheduling.js', import.meta.url), 'utf8');
const scheduling = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const [app, cases, controlPanel, migration, dispatchMigration, production, dispatch, activityLog, stylesheet, barcodeSource, trayAssignmentMigration] = await Promise.all([
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/control-panel.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261213000000_reception_delivery_estimates.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261213010000_tray_dispatch_and_capacity.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/production-board.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/dispatch.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/activity-log.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/app.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/barcode39.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261216203523_default_trays_and_case_assignments.sql', import.meta.url), 'utf8'),
]);
const barcode = await import(`data:text/javascript;base64,${Buffer.from(barcodeSource).toString('base64')}`);

test('minimum estimate defaults to seven weekdays and skips weekends', () => {
  assert.equal(scheduling.DEFAULT_DELIVERY_PREFERENCES.minimum_working_days, 7);
  assert.equal(scheduling.minimumDeliveryDate('2026-12-07', 7), '2026-12-16');
  assert.equal(scheduling.minimumDeliveryDate('2026-12-11', 1), '2026-12-14');
  assert.equal(scheduling.minimumDeliveryDate('2026-12-12', 0), '2026-12-14');
});

test('delivery dates must meet the lead time and fall on a configured working day', () => {
  assert.equal(scheduling.isDeliveryDateAvailable('2026-12-16', '2026-12-16'), true);
  assert.equal(scheduling.isDeliveryDateAvailable('2026-12-15', '2026-12-16'), false);
  assert.equal(scheduling.isDeliveryDateAvailable('2026-12-19', '2026-12-16'), false);
  assert.equal(scheduling.isDeliveryDateAvailable('2026-12-19', '2026-12-16', [6, 7]), true);
});

test('Reception case entry is one intake action with a received state and permission-checked estimate', () => {
  assert.match(app, /user\.role === 'reception'/);
  assert.match(app, /'dispatch':\s*\{[^}]*dispatchOnly:\s*true/s);
  assert.doesNotMatch(app, /#\/notifications|['"]notifications['"]\s*:/i);
  assert.match(app, /'activity-log':\s*\{/);
  assert.match(cases, /is-reception/);
  assert.match(cases, /isReceptionAccount \? 'required' : ''/);
  assert.match(cases, /is-reception'\) \? \{ created_by: signedInUser\.id \} : \{\}/);
  assert.match(cases, /\.from\('cases'\)\.insert/);
  assert.match(dispatchMigration, /NEW\.status:='received'/);
  assert.match(migration, /at least % working days/);
});

test('production board routes cases through QC before dispatch readiness', () => {
  assert.match(production, /supabase\.rpc\('assign_production_case'/);
  assert.doesNotMatch(production, /Start production/);
  assert.match(production, /data-case-status="quality-check"/);
  assert.match(production, /data-qc-bulk-pass/);
  assert.match(production, /data-qc-bulk-review/);
  assert.doesNotMatch(production, /data-case-status="ready-for-dispatch"/);
  assert.match(production, /override_qc_review/);
  assert.match(production, /data-qc-override/);
  assert.match(dispatch, /id="dispatch-create-form"/);
  assert.match(dispatch, /30 numbered case positions/);
  assert.match(dispatch, /Create case list &amp; continue/);
  assert.match(dispatch, /data-wizard-step="3"/);
  assert.match(dispatch, /dispatch-task-board/);
  assert.match(dispatch, /register_dispatch_tray/);
  assert.match(dispatch, /create_dispatch_batch/);
  assert.match(dispatch, /update_dispatch_workflow/);
  assert.match(dispatchMigration, /tray_slot BETWEEN 1 AND 30/);
  assert.match(dispatchMigration, /coalesce\(v_role,''\) NOT IN \('admin','reception','dispatcher'\)/);
  assert.match(dispatchMigration, /Only completed cases can be packed for dispatch/);
  assert.match(dispatchMigration, /OLD\.status='received' AND NEW\.status='in-production'/);
  assert.match(dispatchMigration, /OLD\.status='in-production' AND NEW\.status='ready-for-dispatch'/);
  assert.match(dispatchMigration, /Only Reception, Dispatcher, or Admin can manage dispatch/);
});

test('Default tray pool supports case intake/edit preassignment and dispatch visibility', () => {
  assert.match(trayAssignmentMigration, /generate_series\(1, 20\)/);
  assert.match(trayAssignmentMigration, /ADD COLUMN IF NOT EXISTS tray_id uuid/);
  assert.match(trayAssignmentMigration, /A tray can hold at most 30 active cases/);
  assert.match(trayAssignmentMigration, /The case is assigned to a different tray/);
  assert.match(cases, /Assigned tray/);
  assert.match(cases, /id="f-tray"/);
  assert.match(cases, /id="e-tray"/);
  assert.match(cases, /tray_id:\s+document\.getElementById\('f-tray'\)\.value \|\| null/);
  assert.match(cases, /tray_id:\s+root\.querySelector\('#e-tray'\)\.value \|\| null/);
  assert.match(dispatch, /Assigned \${escape\(assignedTray\.tray_code\)}/);
  assert.match(dispatch, /Tray pool/);
  assert.match(dispatch, /data-wizard-step="1"/);
});

test('Activity Log remains audit-backed and tray labels are scannable Code 39', () => {
  assert.match(activityLog, /from\('activity_audit_log'\)/);
  assert.match(activityLog, /Recent record changes/i);
  const svg = barcode.barcode39Svg('TRAY-0001');
  assert.match(svg, /<svg/);
  assert.match(svg, /TRAY-0001/);
  assert.throws(() => barcode.barcode39Svg('TRAY:0001'));
});

test('control panel exposes reception role and persists a seven-day configurable lead time', () => {
  assert.match(controlPanel, /value="reception"/);
  assert.match(controlPanel, /value="dispatcher"/);
  assert.match(controlPanel, /s-minimum-working-days/);
  assert.match(controlPanel, /s-daily-dispatch-capacity/);
  assert.match(controlPanel, /minimum_working_days: Math\.min/);
  assert.match(migration, /minimum_working_days integer NOT NULL DEFAULT 7/);
  assert.match(migration, /'admin', 'tech', 'reception', 'dispatcher'/);
  assert.match(migration, /reception_case_stage_insert/);
  assert.match(dispatchMigration, /daily_dispatch_capacity integer NULL/);
  assert.match(dispatchMigration, /v_active_count\+array_length\(p_case_ids,1\)>v_capacity/);
  assert.match(controlPanel, /No cap yet/);
  assert.match(dispatchMigration, /public\.cases c WHERE c\.delivery_date=NEW\.delivery_date/);
});
