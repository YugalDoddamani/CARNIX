import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cases = readFileSync(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../sql/20261230100000_patient_names_and_unit_codes.sql', import.meta.url), 'utf8');

test('new cases require patient name and persist the selected doctor name with patient and unit IDs', () => {
  assert.match(cases, /id="f-patient-name"[^>]*required/);
  assert.match(cases, /doctor_name:\s+doctorSelect\.selectedOptions\[0\]/);
  assert.match(cases, /patient_name:\s+patientNameInput\.value\.trim\(\)/);
  assert.match(migration, /ALTER TABLE public\.patients[\s\S]*ADD COLUMN IF NOT EXISTS full_name text/);
  assert.match(migration, /ALTER TABLE public\.cases[\s\S]*ADD COLUMN IF NOT EXISTS patient_name text/);
  assert.match(migration, /NEW\.patient_name := v_name/);
});

test('every case receives a separate stable Unit ID while patient barcode stays reusable', () => {
  assert.match(migration, /unit_number bigint GENERATED ALWAYS AS IDENTITY/);
  assert.match(migration, /'UNIT-' \|\| lpad\(unit_number::text, 10, '0'\)/);
  assert.match(cases, /barcode39Svg\(c\.patient_identifier\)/);
  assert.match(cases, /Unit \$\{escapeHtml\(c\.unit_code\)\}/);
  assert.match(cases, /Barcode identifies the patient; Unit ID identifies this case/);
});

test('name changes are recorded and case intake RPC inserts the patient name transactionally', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.patient_name_history/);
  assert.match(migration, /previous_name, new_name, changed_by/);
  assert.match(migration, /create_case_with_stages\(jsonb,jsonb\)/);
  assert.match(migration, /Could not find case insert values for patient name/);
});
