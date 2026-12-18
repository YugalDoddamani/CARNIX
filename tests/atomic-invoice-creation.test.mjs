import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../sql/20261218124254_phase3_atomic_invoice_creation.sql', import.meta.url), 'utf8');
const page = await readFile(new URL('../assets/js/pages/billing.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8');

test('invoice creation uses one database transaction and locks/revalidates the selected cases and stages', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.create_invoice_atomic/);
  assert.match(migration, /public\.can_manage_operations\(\)/);
  assert.match(migration, /ORDER BY c\.id\s+FOR UPDATE/);
  assert.match(migration, /ORDER BY s\.case_id, s\.position, s\.id\s+FOR UPDATE/);
  assert.match(migration, /c\.invoice_id IS NULL/);
  assert.match(migration, /btrim\(c\.doctor_name\)/);
  assert.match(migration, /c\.received_date >= p_start_date/);
  assert.match(migration, /c\.received_date <= p_end_date/);
});

test('server snapshots totals and item rows, assigns a server invoice number, and links cases atomically', () => {
  assert.match(migration, /public\.next_invoice_number\(v_invoice_year\)/);
  assert.match(migration, /coalesce\(s\.amount, round\(s\.unit_price \* s\.quantity, 2\)\)/);
  assert.match(migration, /INSERT INTO public\.invoice_items/);
  assert.match(migration, /set_config\('carnix\.atomic_invoice_write', 'true', true\)/);
  assert.match(migration, /UPDATE public\.cases\s+SET invoice_id = v_invoice\.id/);
  assert.match(migration, /RETURNS jsonb/);
});

test('browser invoice creation is RPC-only and historical invoice deletion is not offered', () => {
  const start = page.indexOf('// Save as invoice');
  const end = page.indexOf('// Saved invoice downloads', start);
  const saveFlow = page.slice(start, end);
  assert.match(saveFlow, /rpc\('create_invoice_atomic'/);
  assert.doesNotMatch(saveFlow, /from\('invoices'\)\.insert/);
  assert.doesNotMatch(saveFlow, /from\('invoice_items'\)\.insert/);
  assert.doesNotMatch(saveFlow, /from\('cases'\)\.update\(\{ invoice_id/);
  assert.match(saveFlow, /was saved, but history could not refresh/);
  assert.doesNotMatch(page, /data-action="delete">Delete invoice/);
  assert.match(migration, /REVOKE INSERT, UPDATE, DELETE ON public\.invoice_items FROM anon, authenticated/);
  assert.match(migration, /GRANT UPDATE \(status, paid_at\) ON public\.invoices TO authenticated/);
  assert.match(app, /billing\.js\?v=20261220-smile-studio-short-link/);
});
