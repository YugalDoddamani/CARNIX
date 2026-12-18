import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [cases, migration, normalizationMigration, ambiguityFix] = await Promise.all([
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261213030000_doctor_directory.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261213031000_normalize_doctor_directory_inputs.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261218130000_fix_create_doctor_ambiguous_id.sql', import.meta.url), 'utf8'),
]);

test('case entry selects a saved doctor profile and can create one inline', () => {
  assert.match(cases, /\.from\('doctors'\)\.select\('id, doctor_code, name, clinic_name'\)/);
  assert.match(cases, /id="f-doctor" required/);
  assert.match(cases, /id="toggle-new-doctor"/);
  assert.match(cases, /id="new-doctor-panel"/);
  assert.match(cases, /rpc\('create_doctor'/);
  assert.match(cases, /doctor_code/);
  assert.match(cases, /doctor_id:\s+doctorSelect\.value/);
  assert.match(cases, /doctor_name:\s+doctorSelect\.selectedOptions\[0\]\?\.dataset\.name/);
});

test('doctor directory backfills legacy names, assigns stable IDs, and permission-checks creation', () => {
  assert.match(migration, /doctor_number bigint GENERATED ALWAYS AS IDENTITY/);
  assert.match(migration, /'DOC-' \|\| lpad\(doctor_number::text, 6, '0'\)/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS doctor_id uuid/);
  assert.match(migration, /INSERT INTO public\.doctors\(name\)/);
  assert.match(migration, /UPDATE public\.cases c\s+SET doctor_id = d\.id/s);
  assert.match(migration, /role, ''\) NOT IN \('admin', 'reception'\)/);
  assert.match(migration, /FOR SELECT TO authenticated USING \(true\)/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.create_doctor\(text, text\) TO authenticated/);
  assert.doesNotMatch(migration, /DROP COLUMN\s+doctor_name/i);
  assert.match(normalizationMigration, /\[\[:space:\]\]\+/);
});

test('create_doctor qualifies the users id and preserves authorized roles', () => {
  assert.match(ambiguityFix, /FROM public\.users AS u\s+WHERE u\.id = auth\.uid\(\)/);
  assert.match(ambiguityFix, /NOT IN \('admin', 'management', 'reception'\)/);
  assert.match(ambiguityFix, /SELECT d\.id, d\.doctor_code, d\.name, d\.clinic_name/);
  assert.doesNotMatch(ambiguityFix, /WHERE id = auth\.uid\(\)/);
});
