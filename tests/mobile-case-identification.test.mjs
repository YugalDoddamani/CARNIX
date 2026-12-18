import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [casesPage, styles] = await Promise.all([
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/app.css', import.meta.url), 'utf8'),
]);

test('mobile case list exposes the patient/case reference safely when present', () => {
  assert.match(casesPage, /<div class="mcase-reference">\$\{escapeHtml\(c\.patient_identifier\)\}<\/div>/);
  assert.match(casesPage, /c\.patient_identifier\s*\?\s*`<div class="mcase-reference">/);
  assert.match(styles, /\.mcase-reference\s*\{[\s\S]*?overflow-wrap:\s*anywhere/);
});
