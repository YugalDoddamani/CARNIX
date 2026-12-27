import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [migration, cases, inventory, dispatch, app, stylesheet] = await Promise.all([
  readFile(new URL('../sql/20261220160000_lab_stock_issues_and_delivery_day_trays.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/inventory.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/dispatch.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/app.css', import.meta.url), 'utf8'),
]);

test('delivery-date sorting keeps intake unassigned until deliberate bulk filing', () => {
  assert.match(cases, /Sort by outgoing day/);
  assert.match(cases, /data-sort-case/);
  assert.match(cases, /assign_cases_to_day_tray/);
  assert.match(cases, /Use another tray for overflow/);
  assert.match(migration, /day_of_month BETWEEN 1 AND 31/);
  assert.match(migration, /generate_series\(21,31\)/);
  assert.match(migration, /DROP TRIGGER IF EXISTS cases_auto_assign_delivery_day_tray/);
  assert.match(migration, /physical day tray cannot mix delivery dates/i);
});

test('day tray assignment checks date grouping, capacity, and operational permissions server-side', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.assign_cases_to_day_tray/);
  assert.match(migration, /cardinality\(p_case_ids\)>30/);
  assert.match(migration, /v_occupied\+v_case_count>30/);
  assert.match(migration, /v_tray\.day_of_month IS DISTINCT FROM v_day/);
  assert.match(migration, /NOT IN \('admin','management','reception','dispatcher'\)/);
  assert.match(dispatch, /name="day_of_month"/);
  assert.match(dispatch, /p_day_of_month: day/);
  assert.match(dispatch, /DAY-OF-MONTH TRAY/);
  assert.match(dispatch, /<h1>\$\{escape\(day \|\| '—'\)\}<\/h1>/);
});

test('inventory issue records stock transfer with authenticated member and timestamp without a consumption workflow', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.inventory_lab_issues/);
  assert.match(migration, /issued_by uuid NOT NULL REFERENCES public\.users\(id\)/);
  assert.match(migration, /created_at timestamptz NOT NULL DEFAULT now\(\)/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.issue_inventory_to_lab/);
  assert.match(migration, /Only % % are available to issue/);
  assert.match(inventory, /Issue to lab/);
  assert.match(inventory, /issue_inventory_to_lab/);
  assert.match(inventory, /Issued to lab:/);
  assert.match(inventory, /not consumption/);
  assert.doesNotMatch(inventory, /How much was consumed|quantity consumed/i);
});

test('technicians can reach inventory issue UI but cannot edit inventory balances', () => {
  assert.match(app, /!\['production','inventory'\]\.includes\(key\)/);
  assert.match(stylesheet, /data-route="inventory"/);
  assert.match(inventory, /\['admin', 'management'\]\.includes\(document\.body\.dataset\.role\)/);
  assert.match(migration, /'admin','management','tech','reception','dispatcher'/);
});
