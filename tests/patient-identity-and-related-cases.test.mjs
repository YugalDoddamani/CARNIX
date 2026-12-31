import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8');
const sql = readFileSync(new URL('../sql/20261228110000_patient_identity_and_related_case_history.sql', import.meta.url), 'utf8');

test('case intake uses generated/reused ten-digit patient IDs and prevents editing saved IDs', () => {
  assert.match(ui, /pattern="\[0-9\]\{10\}" maxlength="10"/);
  assert.match(ui, /leave blank to generate/i);
  assert.match(ui, /id="e-patient"[^>]*readonly/);
});

test('corrections and repeats create new cases linked to the original with a required reason', () => {
  assert.match(ui, /id="f-related-case"/);
  assert.match(ui, /id="f-related-type"/);
  assert.match(ui, /id="f-related-reason"/);
  assert.match(ui, /create_related_case_with_stages/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.create_related_case_with_stages/);
  assert.match(sql, /remake_of_case_id = p_parent_case_id/);
  assert.match(sql, /remake_reason = btrim\(p_reason\)/);
});

test('database generates unique 10-digit identifiers and preserves original cases', () => {
  assert.match(sql, /patient_number bigint GENERATED ALWAYS AS IDENTITY/);
  assert.match(sql, /lpad\(patient_number::text, 10, '0'\)/);
  assert.match(sql, /patient_code text GENERATED ALWAYS/);
  assert.match(sql, /Patient IDs cannot be changed/);
  assert.match(sql, /ON DELETE RESTRICT/);
  assert.match(sql, /source case's patient record and leaves the source case untouched/);
});
