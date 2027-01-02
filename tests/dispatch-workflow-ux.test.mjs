import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [dispatch, planner, app, migration, stylesheet] = await Promise.all([
  readFile(new URL('../assets/js/pages/dispatch.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/delivery-planning.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261229110000_dispatch_operator_access.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/dispatch-planner.css', import.meta.url), 'utf8'),
]);

test('Reception can complete delivery assignment and route preparation from Dispatch', () => {
  assert.match(dispatch, /const canPlanRoutes = \['admin','management','reception','dispatcher'\]/);
  assert.match(dispatch, /canRegister && allPreparedCasesAssigned/);
  assert.match(planner, /list_delivery_agents/);
  assert.match(planner, /Send to agent &amp; notify/);
  assert.match(migration, /create_dispatch_batch\(date,text,text,text,jsonb\)/);
  assert.match(migration, /create_tray_dispatch\(text,date,text,text,text,uuid\[\]\)/);
  assert.match(migration, /''management''/);
  assert.match(migration, /public\.create_dispatch_batch\(date,text,text,text,jsonb\)/);
});

test('Changing dispatch date retains current case and tray selection in the page', () => {
  assert.match(dispatch, /if \(!changeDeliveryPlanningDate\(nextDate\)\) \{ event\.target\.value = selectedDate; return; \}/);
  assert.match(dispatch, /setDeliveryPlanningDate\(selectedDate\)/);
  assert.match(dispatch, /dateBadge\.textContent = dateLabel\(selectedDate\)/);
  assert.doesNotMatch(dispatch, /if \(event\.target\.id === 'dispatch-date'\)[\s\S]{0,350}root\.innerHTML = await renderDispatch\(\)/);
});

test('Dispatch batch submission is single-flight and keeps selections after an error', () => {
  assert.match(dispatch, /if \(batchSubmissionPending\) return/);
  assert.match(dispatch, /batchSubmissionPending = true/);
  assert.match(dispatch, /Your selections are still here/);
  assert.match(dispatch, /submit\.disabled = false/);
});

test('Dispatch responsive styles retain tablet and mobile adaptations', () => {
  assert.match(stylesheet, /@media\s*\(max-width:\s*1000px\)/);
  assert.match(stylesheet, /@media\s*\(max-width:\s*620px\)/);
  assert.match(app, /dispatch\.js\?v=20261212-pending-batch-date/);
});
