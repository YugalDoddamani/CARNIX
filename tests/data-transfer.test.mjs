import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [source, archMigration] = await Promise.all([
  readFile(new URL('../assets/js/data-transfer.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261218134000_case_arch_tooth_units.sql', import.meta.url), 'utf8'),
]);
const transfer = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

const id = '46aa45ad-dab6-48dd-b2ec-0d80d9af8a33';
const caseId = '8baa10b4-17f1-4ef9-b3a1-d6fc21dbda02';

test('CSV parser handles commas, escaped quotes, CRLF, and embedded newlines', () => {
  const parsed = transfer.parseCSV('\uFEFFid,doctor_name,notes\r\n"' + id + '","Dr. A, DDS","line one\nline ""two"""\r\n');
  assert.deepEqual(parsed.headers, ['id', 'doctor_name', 'notes']);
  assert.equal(parsed.records[0].doctor_name, 'Dr. A, DDS');
  assert.equal(parsed.records[0].notes, 'line one\nline "two"');
});

test('CSV parser rejects mismatched widths, duplicate headers, and unterminated quotes', () => {
  assert.throws(() => transfer.parseCSV('id,name\n1'), /expected 2/);
  assert.throws(() => transfer.parseCSV('id,id\na,b'), /duplicate/);
  assert.throws(() => transfer.parseCSV('id,name\n1,"open'), /inside a quoted/);
});

test('CSV export follows canonical field order and escapes spreadsheet formulas', () => {
  const csv = transfer.toCSV('inventory', [{ id, name: '=IMPORTDATA("x")', quantity: 3 }]);
  assert.match(csv, /^\uFEFF"id","name","category"/);
  assert.match(csv, /'=IMPORTDATA\(""x""\)/);
});

test('case upserts normalize allowed fields and exclude workflow/billing columns', () => {
  const result = transfer.prepareImportRows('cases', [{
    id, doctor_name: 'Dr. Test', received_date: '2026-12-12', status: 'delivered',
    payment_status: true, invoice_id: 'not-an-id', created_by: 'ignored',
  }], new Set([id]));
  assert.equal(result.updates, 1);
  assert.equal(result.ready[0].row.doctor_name, 'Dr. Test');
  assert.equal(result.ready[0].row.status, undefined);
  assert.equal(result.ready[0].row.payment_status, undefined);
  assert.deepEqual(new Set(result.ignoredFields), new Set(['status', 'payment_status', 'invoice_id', 'created_by']));
  assert.deepEqual(result.errors, []);
});

test('case arch and FDI tooth units import as typed values and reject conflicting arch selections', () => {
  const imported = transfer.prepareImportRows('cases', [{
    id, doctor_name: 'Dr. Test', received_date: '2026-12-12', arch: 'both', tooth_units: '["11","36"]',
  }], new Set());
  assert.deepEqual(imported.errors, []);
  assert.equal(imported.ready[0].row.arch, 'both');
  assert.deepEqual(imported.ready[0].row.tooth_units, ['11', '36']);

  const conflict = transfer.prepareImportRows('cases', [{
    id, doctor_name: 'Dr. Test', received_date: '2026-12-12', arch: 'upper', tooth_units: '["36"]',
  }], new Set());
  assert.match(conflict.errors[0], /Upper arch cases/);
  assert.match(archMigration, /cases_arch_tooth_units_consistency_check/);
  assert.match(archMigration, /tooth_units text\[\] NOT NULL DEFAULT '\{\}'::text\[\]/);
  assert.match(archMigration, /arch = CASE WHEN v_row \? 'arch'/);
});

test('new related records require validated fields and preserve typed values', () => {
  const result = transfer.prepareImportRows('case_stages', [{
    id, case_id: caseId, position: '2', case_type: 'Crown', label: '', unit_price: '123.50', quantity: '2', amount: '247.00',
  }], new Set());
  assert.equal(result.inserts, 1);
  assert.deepEqual(result.ready[0].row, { id, case_id: caseId, position: 2, case_type: 'Crown', label: null, unit_price: 123.5, quantity: 2 });
  assert.deepEqual(result.ignoredFields, ['amount']);
});

test('import validation rejects duplicate IDs and invalid dates, UUIDs, and numbers', () => {
  const duplicate = transfer.prepareImportRows('inventory', [
    { id, name: 'One' }, { id, name: 'Two' },
  ], new Set());
  assert.equal(duplicate.ready.length, 1);
  assert.match(duplicate.errors[0], /duplicate id/i);

  const invalid = transfer.prepareImportRows('cases', [
    { id, doctor_name: 'Dr. A', received_date: '2026-02-30' },
    { id: 'bad-id', doctor_name: 'Dr. B', received_date: '2026-12-12' },
  ], new Set());
  assert.equal(invalid.ready.length, 0);
  assert.equal(invalid.errors.length, 2);
});

test('CSV template blanks defer to safe database defaults', () => {
  const stage = transfer.prepareImportRows('case_stages', [{ id, case_id: caseId, case_type: 'Crown', unit_price: '0', position: '', quantity: '' }], new Set());
  assert.deepEqual(stage.errors, []);
  assert.equal(stage.ready[0].row.position, undefined);
  assert.equal(stage.ready[0].row.quantity, undefined);
  const price = transfer.prepareImportRows('price_list', [{ id, case_type: 'Crown', label: 'Full', price: '10', active: '' }], new Set());
  assert.deepEqual(price.errors, []);
  assert.equal(price.ready[0].row.active, undefined);
});

test('rows without IDs are assigned a stable UUID for preview and commit', () => {
  const result = transfer.prepareImportRows('inventory', [{ name: 'Wax' }], new Set());
  assert.equal(result.ready.length, 1);
  assert.match(result.ready[0].id, transfer.UUID_PATTERN);
  assert.equal(result.ready[0].row.id, result.ready[0].id);
});

test('inventory movement audit history is export-only', () => {
  assert.ok(transfer.EXPORT_TABLES.includes('inventory_movements'));
  assert.ok(transfer.READ_ONLY_EXPORT_TABLES.includes('inventory_movements'));
  assert.equal(transfer.IMPORT_ORDER.includes('inventory_movements'), false);
  const csv = transfer.toCSV('inventory_movements', [{ movement_type: 'purchase', quantity_change: 2 }]);
  assert.match(csv, /movement_type/);
});
