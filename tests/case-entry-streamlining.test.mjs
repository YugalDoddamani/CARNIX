import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [cases, styles, app] = await Promise.all([
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/refinements.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
]);

test('new case keeps required intake fields up front and groups secondary details accessibly', () => {
  assert.match(cases, /<details class="case-optional-details">/);
  assert.match(cases, /Patient reference, tray assignment and notes/);
  assert.match(cases, /id="f-patient"/);
  assert.match(cases, /id="f-tray"/);
  assert.match(cases, /id="f-notes"/);
  assert.match(cases, /<label class="case-field-label" for="f-doctor">Doctor<\/label>[\s\S]*?<select id="f-doctor" required>/);
  assert.match(cases, /class="btn-ghost case-add-doctor" id="toggle-new-doctor"/);
  assert.match(styles, /\.case-optional-details summary:focus-visible/);
  assert.match(styles, /@media\(max-width:600px\)[\s\S]*\.case-optional-details summary/);
});

test('adding a case stage moves keyboard focus to its case type', () => {
  assert.match(cases, /function addStage\(focusNewStage = false\)/);
  assert.match(cases, /if \(focusNewStage\) row\.querySelector\('\.stage-type'\)\?\.focus\(\)/);
  assert.match(cases, /getElementById\('add-stage'\)\.onclick = \(\) => addStage\(true\)/);
  assert.match(cases, /aria-label="Remove this stage"/);
});

test('case-entry changes are cache-busted in the application route loader', () => {
  assert.match(app, /pages\/cases\.js\?v=20261219-cases-list/);
});
