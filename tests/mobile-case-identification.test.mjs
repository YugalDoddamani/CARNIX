import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [casesPage, styles] = await Promise.all([
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/app.css', import.meta.url), 'utf8'),
]);

test('mobile case list exposes the patient/case reference safely when present', () => {
  assert.match(casesPage, /c\.patient_name \? `<div class="mcase-reference">\$\{escapeHtml\(c\.patient_name\)\}<\/div>`/);
  assert.match(casesPage, /c\.patient_identifier \? `<div class="mcase-reference">Patient ID · \$\{escapeHtml\(c\.patient_identifier\)\}<\/div>`/);
  assert.match(casesPage, /c\.unit_code \? `<div class="mcase-reference">Unit ID · \$\{escapeHtml\(c\.unit_code\)\}<\/div>`/);
  assert.match(styles, /\.mcase-reference\s*\{[\s\S]*?overflow-wrap:\s*anywhere/);
});
