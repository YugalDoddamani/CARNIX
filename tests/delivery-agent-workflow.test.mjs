import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [migration, privacyMigration, app, html, planner, agent, directory, worker, middleware, controlPanel, workspaceCss] = await Promise.all([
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
]);

test('delivery role is restricted to assigned stops and is not granted case details', () => {
  assert.match(migration, /delivery_agent/);
  assert.match(privacyMigration, /DROP POLICY IF EXISTS "cases read"/);
  assert.match(privacyMigration, /cases_read_non_delivery_agent/);
  assert.match(migration, /case_stages_read_non_delivery_agent/);
  assert.match(migration, /dr\.agent_id=auth\.uid\(\)/);
  assert.match(migration, /get_my_delivery_stops/);
  assert.match(agent, /get_my_delivery_stops/);
  assert.doesNotMatch(agent, /patient_identifier|case_id/);
  assert.match(app, /user\.role === 'delivery_agent' && key !== 'delivery'/);
  assert.match(controlPanel, /value="delivery_agent"/);
});

test('routes group deliveries by clinic and pickups independently; agent completion is stop-level', () => {
  assert.match(planner, /data-delivery-doctor/);
  assert.match(planner, /data-pickup-doctor/);
  assert.match(planner, /create_delivery_run/);
  assert.match(planner, /reorder_delivery_stops/);
  assert.match(agent, /data-stop-action="complete"/);
  assert.match(agent, /Mark delivered/);
  assert.match(agent, /Mark picked up/);
  assert.match(migration, /delivery_stop_cases/);
  assert.match(migration, /delivery_status='completed'/);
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

test('all pages have a current-page refresh and collapsible context panel', () => {
  assert.match(html, /id="workspace-refresh"/);
  assert.match(html, /id="workspace-assistant-toggle"/);
  assert.match(html, /id="workspace-assistant"/);
  assert.match(app, /Refreshing will discard unsaved form changes/);
  assert.match(app, /await navigate\(\)/);
  assert.match(workspaceCss, /workspace-context-collapsed/);
  assert.match(workspaceCss, /\.delivery-agent-page/);
});
