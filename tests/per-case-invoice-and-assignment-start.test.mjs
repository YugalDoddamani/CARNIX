import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const billing = readFileSync(new URL('../assets/js/pages/billing.js', import.meta.url), 'utf8');
const invoicesSql = readFileSync(new URL('../sql/20261230110000_atomic_per_case_doctor_invoices.sql', import.meta.url), 'utf8');
const productionSql = readFileSync(new URL('../sql/20261230120000_assignment_starts_production.sql', import.meta.url), 'utf8');
const productionPage = readFileSync(new URL('../assets/js/pages/production-board.js', import.meta.url), 'utf8');

test('individual invoice creation is atomic per case and limited to case-ready patient identities', () => {
  assert.match(billing, /rpc\('create_case_invoices_atomic'/);
  assert.match(invoicesSql, /FOR v_case IN[\s\S]*ARRAY\[v_case\.id\]/);
  assert.match(invoicesSql, /nullif\(btrim\(c\.patient_identifier\), ''\) IS NOT NULL/);
  assert.match(invoicesSql, /c\.invoice_id IS NULL/);
  assert.match(invoicesSql, /public\.can_manage_operations\(\)/);
  assert.match(billing, /Patient ID \$\{it\.patient_identifier\}/);
  assert.match(billing, /Unit \$\{it\.unit_code\}/);
  assert.match(billing, /selectedCaseCount > 100/);
});

test('assigning a registered technician starts the case and task without technician acceptance', () => {
  assert.match(productionSql, /role = 'tech'/);
  assert.match(productionSql, /SET status = 'in-production'/);
  assert.match(productionSql, /require_technician_assignment_to_start/);
  assert.match(productionSql, /Assign a registered technician to start production/);
  assert.match(productionSql, /status = CASE WHEN status = 'blocked' THEN 'blocked' ELSE 'in-progress' END/);
  assert.match(productionSql, /started_at = coalesce\(started_at, now\(\)\)/);
  assert.doesNotMatch(productionPage, /Start task/);
});
