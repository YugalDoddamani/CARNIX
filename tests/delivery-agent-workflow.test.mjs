import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [migration, privacyMigration, app, html, planner, agent, directory, worker, middleware, controlPanel, workspaceCss, dispatchPage, boardCss, appendPickupMigration, routeCompletionMigration, deliveryAgentCss, pushFunction, appCss, batchMigration, routeTimesMigration, bulkCompletionRepair, trayReassignmentMigration] = await Promise.all([
  readFile(new URL('../sql/20261216190000_delivery_agent_routes_and_push.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261216192000_delivery_agent_case_privacy_guard.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/delivery-planning.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/delivery-agent.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/doctor-directory.js', import.meta.url), 'utf8'),
  readFile(new URL('../sw.js', import.meta.url), 'utf8'),
  readFile(new URL('../functions/_middleware.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/control-panel.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/workspace.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/dispatch.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/dispatch-planner.css', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261217145502_append_delivery_pickup.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261212170000_delivery_agent_auto_start_and_bulk_completion.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/delivery-agent.css', import.meta.url), 'utf8'),
  readFile(new URL('../supabase/functions/delivery-push/index.ts', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/app.css', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261218110000_dispatch_parent_batches_and_ready_case_dates.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261218181200_dispatch_route_timestamps.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261218190000_delivery_agent_complete_all_rpc.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261220150000_dispatch_reassign_case_trays.sql', import.meta.url), 'utf8'),
]);

test('delivery role is restricted to assigned stops and is not granted case details', () => {
  assert.match(migration, /delivery_agent/);
  assert.match(privacyMigration, /DROP POLICY IF EXISTS "cases read"/);
  assert.match(privacyMigration, /cases_read_non_delivery_agent/);
  assert.match(migration, /case_stages_read_non_delivery_agent/);
  assert.match(migration, /dr\.agent_id=auth\.uid\(\)/);
  assert.match(migration, /get_my_delivery_stops/);
  assert.match(agent, /get_my_delivery_stops/);
  assert.match(agent, /chooseInitialRouteDate/);
  assert.match(agent, /delivery_runs/);
  assert.match(agent, /data-refresh-delivery-route/);
  assert.match(agent, /No route is assigned for/);
  assert.doesNotMatch(agent, /patient_identifier|case_id/);
  assert.match(app, /user\.role === 'delivery_agent' && key !== 'delivery'/);
  assert.match(controlPanel, /value="delivery_agent"/);
});

test('routes group deliveries by clinic and pickups independently; agent completion is stop-level', () => {
  assert.match(planner, /data-delivery-doctor/);
  assert.match(planner, /id="draft-pickup-select"/);
  assert.match(planner, /if \(event\.target\.id === 'draft-pickup-select'\)/);
  assert.match(planner, /Choosing a clinic adds it to this unsaved route immediately/);
  assert.match(planner, /create_delivery_run/);
  assert.match(planner, /from\('cases'\)\.select\('id,doctor_id,doctor_name,patient_identifier,delivery_date,status'\)\.eq\('status', 'ready-for-dispatch'\)\.order/);
  assert.match(planner, /reorder_delivery_stops/);
  assert.match(agent, /data-stop-action="complete"/);
  assert.match(agent, /Mark delivered/);
  assert.match(agent, /Mark picked up/);
  assert.match(agent, /aria-label="\$\{actionLabel\} for \$\{esc\(stop\.clinic_name \|\| stop\.doctor_name\)\}"/);
  assert.doesNotMatch(agent, /data-stop-action="start"|>Start</);
  assert.match(agent, /data-complete-run/);
  assert.match(agent, /rpc\('complete_delivery_run'/);
  assert.match(agent, /Complete every remaining delivery and pickup on this route/);
  assert.match(app, /pages\/delivery-agent\.js\?v=20261227-fixes/);
  assert.match(html, /delivery-agent\.css\?v=20261212-route-completion/);
  assert.match(routeCompletionMigration, /delivery_runs_start_on_assignment/);
  assert.match(routeCompletionMigration, /NEW\.status:='in-progress'/);
  assert.match(routeCompletionMigration, /NEW\.delivery_status:='in-progress'/);
  assert.match(routeCompletionMigration, /CREATE OR REPLACE FUNCTION public\.complete_delivery_run/);
  assert.match(bulkCompletionRepair, /CREATE OR REPLACE FUNCTION public\.complete_delivery_run\(p_run_id uuid\)/);
  assert.match(bulkCompletionRepair, /v_run\.agent_id IS DISTINCT FROM auth\.uid\(\)/);
  assert.match(bulkCompletionRepair, /public\.can_manage_delivery\(\)/);
  assert.match(bulkCompletionRepair, /REVOKE ALL ON FUNCTION public\.complete_delivery_run\(uuid\)/);
  assert.match(bulkCompletionRepair, /GRANT EXECUTE ON FUNCTION public\.complete_delivery_run\(uuid\) TO authenticated/);
  assert.match(routeCompletionMigration, /v_run\.agent_id<>auth\.uid\(\)/);
  assert.match(routeCompletionMigration, /delivery_status='completed'/);
  assert.match(deliveryAgentCss, /\.delivery-agent-page \{ display: grid/);
  assert.match(deliveryAgentCss, /\.delivery-task-complete-all/);
  assert.match(deliveryAgentCss, /@media \(max-width: 420px\)/);
  assert.match(migration, /delivery_stop_cases/);
  assert.match(migration, /delivery_status='completed'/);
});

test('dispatch builds a clinic-group delivery list and can append a live pickup with notification', () => {
  assert.match(planner, /\.eq\('status', 'preparing'\)/);
  assert.match(planner, /data-source-key/);
  assert.match(planner, /draggable="true"/);
  assert.match(planner, /data-route-drop-zone/);
  assert.match(planner, /data-add-selected-route/);
  assert.match(planner, /Delivery list/);
  assert.match(planner, /data-add-source=/);
  assert.match(planner, /data-source-select=/);
  assert.match(planner, /directly to this agent's route/);
  assert.match(planner, /Add selected groups/);
  assert.match(planner, /Send to agent &amp; notify/);
  assert.match(planner, /create_delivery_run/);
  assert.match(planner, /from\('cases'\)\.select\('id,doctor_id,doctor_name,patient_identifier,delivery_date,status'\)\.eq\('status', 'ready-for-dispatch'\)\.order/);
  assert.match(planner, /data-send-active-pickup/);
  assert.match(planner, /function renderSavedRoutesSummary/);
  assert.match(planner, /Completed routes/);
  assert.match(planner, /data-saved-route=/);
  assert.match(planner, /const canEditOrder = \['assigned','in-progress'\]/);
  assert.match(planner, /renderDeliveryPlanner\(\{ savedOnly \}\)/);
  assert.match(planner, /append_delivery_pickup/);
  assert.match(planner, /notify_pickup/);
  assert.match(appendPickupMigration, /public\.can_manage_delivery\(\)/);
  assert.match(appendPickupMigration, /v_run_status NOT IN \('assigned','in-progress'\)/);
  assert.match(appendPickupMigration, /pickup_status='assigned'/);
  assert.match(pushFunction, /New clinic pickup added/);
  assert.match(dispatchPage, /Tray pool/);
  assert.match(dispatchPage, /Select cases/);
  assert.match(dispatchPage, /Create case list &amp; continue/);
  assert.match(dispatchPage, /const deliveryDay = item\.delivery_date[\s\S]*const options = deliveryDay \? usableTrays\.filter/);
  assert.match(dispatchPage, /options\.find\(tray => tray\.id === item\.tray_id\) \|\| options\[0\]/);
  assert.match(dispatchPage, /data-open-tray-pool/);
  assert.match(trayReassignmentMigration, /UPDATE public\.cases SET tray_id=v_tray_id/);
  assert.match(trayReassignmentMigration, /Case already belongs to an active dispatch/);
  assert.match(trayReassignmentMigration, /GRANT EXECUTE ON FUNCTION public\.create_tray_dispatch/);
  assert.match(dispatchPage, /dispatch-select-all/);
  assert.match(dispatchPage, /data-tooltip="Select every available QC-passed case/);
  assert.doesNotMatch(dispatchPage, /name="destination"|name="method"|name="courier_name"/);
  assert.match(dispatchPage, /p_destination: 'Lab dispatch'/);
  assert.match(dispatchPage, /p_method: 'Delivery agent'/);
  assert.match(planner, /set_delivery_run_timestamps/);
  assert.match(planner, /data-run-departed/);
  assert.match(planner, /data-run-arrived/);
  assert.match(planner, /data-toggle-all-source-groups/);
  assert.match(routeTimesMigration, /delivery_runs_arrived_after_departure/);
  assert.match(routeTimesMigration, /CREATE OR REPLACE FUNCTION public\.set_delivery_run_timestamps/);
  assert.match(routeTimesMigration, /public\.can_manage_delivery\(\)/);
  assert.match(dispatchPage, /item\.delivery_date === selectedDate/);
  assert.match(trayReassignmentMigration, /v_case\.delivery_date IS DISTINCT FROM p_delivery_date/);
  assert.match(dispatchPage, /create_dispatch_batch/);
  assert.match(batchMigration, /CREATE TABLE IF NOT EXISTS public\.dispatch_batches/);
  assert.match(batchMigration, /CREATE OR REPLACE FUNCTION public\.create_dispatch_batch/);
  assert.match(batchMigration, /coalesce\(v_role,''\) NOT IN \('admin','reception','dispatcher'\)/);
  assert.match(batchMigration, /u\.role='delivery_agent'/);
  assert.doesNotMatch(batchMigration, /Every assigned case must be scheduled for the run date/);
  assert.match(dispatchPage, /data-wizard-step="3"/);
  assert.match(dispatchPage, /Hand over/);
  assert.match(dispatchPage, /Available after the agent route is saved/);
  assert.match(dispatchPage, /data-wizard-step="2"/);
  assert.match(dispatchPage, /dispatch-task-board/);
  assert.match(dispatchPage, /savedOnly: allPreparedCasesAssigned/);
  assert.match(dispatchPage, /canRegister && allPreparedCasesAssigned/);
  assert.match(dispatchPage, /canRegister && hasPreparedBatch/);
  assert.match(dispatchPage, /aria-labelledby="dispatch-step-1-title"/);
  assert.doesNotMatch(dispatchPage, /<details class="dispatch-wizard-step"/);
  assert.match(planner, /ordered list when it is ready/);
  assert.match(planner, /carnix:delivery-plan-saved/);
  assert.doesNotMatch(planner, /delivery-plan-date/);
  assert.match(dispatchPage, /dispatch-create-form/);
  assert.match(appCss, /\.dispatch-route-builder/);
  assert.match(appCss, /\.dispatch-midrun-pickup/);
  assert.match(boardCss, /\.dispatch-task-board \{ display:grid; grid-template-columns:minmax\(0,1fr\); gap:14px/);
  assert.match(boardCss, /\.dispatch-flow-track \{ display:grid; grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(boardCss, /\.dispatch-task-board \.dispatch-route-builder \{ grid-template-columns:minmax\(0,1fr\) minmax\(0,1\.15fr\)/);
  assert.match(boardCss, /@media \(max-width: 760px\)/);
  assert.match(boardCss, /\.dispatch-task-board \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(boardCss, /\.dispatch-task-board \.dispatch-case-choice > input\[type="checkbox"\] \{ width: 20px; height: 20px; \}/);
  assert.match(boardCss, /\.dispatch-upcoming-card/);
  assert.match(boardCss, /\.dispatch-completed-routes/);
  assert.match(boardCss, /\.dispatch-saved-route > summary/);
});

test('doctor directory stores map coordinates and exposes route-ready Maps links', () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS latitude double precision/);
  assert.match(migration, /save_doctor_profile/);
  assert.match(directory, /latitude/);
  assert.match(directory, /google\.com\/maps\/search/);
  assert.match(html, /Doctor directory/);
});

test('assignment sends a privacy-safe web push and the service worker opens the route', () => {
  assert.match(planner, /functions\.invoke\('delivery-push'/);
  assert.match(worker, /addEventListener\('push'/);
  assert.match(worker, /notificationclick/);
  assert.match(worker, /app\.html#\/delivery/);
  assert.match(agent, /requestPermission/);
  assert.match(middleware, /SUPABASE_PUBLISHABLE_KEY/);
});

test('dispatch workflow is a connected, readable sequence and removes shell filler labels', () => {
  assert.doesNotMatch(html, /Case workflow|CARNIX <span aria-hidden="true">\/<\/span> LAB OPERATIONS/);
  assert.match(html, /<span>Cases<\/span>/);
  assert.match(html, /id="page-title"/);
  assert.match(dispatchPage, /class="dispatch-task-board"/);
  assert.match(dispatchPage, /Select cases/);
  assert.match(dispatchPage, /Assign agent/);
  assert.match(dispatchPage, /Hand over/);
  assert.doesNotMatch(dispatchPage, /<details class="dispatch-wizard-step"/);
});

test('all pages have a current-page refresh and collapsible context panel', () => {
  assert.match(html, /id="workspace-refresh"/);
  assert.match(html, /id="workspace-assistant-toggle"/);
  assert.match(html, /id="workspace-assistant"/);
  assert.match(app, /Refreshing will discard unsaved form changes/);
  assert.match(app, /await navigate\(\)/);
  assert.match(workspaceCss, /workspace-context-collapsed/);
  assert.match(workspaceCss, /\.delivery-agent-page/);
});
