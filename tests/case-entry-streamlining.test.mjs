import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [cases, styles, app, html] = await Promise.all([
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/refinements.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
]);

test('new case keeps tray assignment visible and groups only secondary details accessibly', () => {
  const trayField = cases.indexOf('<label class="field"><span>Assigned tray');
  const optionalDetails = cases.indexOf('<details class="case-optional-details">');
  assert.ok(trayField >= 0 && trayField < optionalDetails, 'tray assignment must precede the collapsed optional details');
  assert.match(cases, /More details<\/span><small>Case notes/);
  assert.match(cases, /id="f-patient"/);
  assert.match(cases, /id="f-tray"/);
  assert.match(cases, /id="f-notes"/);
  assert.match(cases, /<label class="case-field-label" for="f-doctor">Doctor<\/label>[\s\S]*?<select id="f-doctor" required>/);
  assert.match(cases, /class="btn-ghost case-add-doctor" id="toggle-new-doctor"/);
  assert.match(styles, /\.case-optional-details summary:focus-visible/);
  assert.match(styles, /\.case-form-message\.error/);
  assert.match(styles, /@media\(max-width:600px\)[\s\S]*\.case-optional-details summary/);
});

test('hidden add-doctor controls cannot block case submission and errors remain actionable', () => {
  assert.match(cases, /<form id="case-form" class="case-form" novalidate>/);
  assert.match(cases, /<input id="new-doctor-name" type="text" maxlength="160" autocomplete="organization-title" \/>/);
  assert.match(cases, /if \(!form\.reportValidity\(\)\)/);
  assert.match(cases, /case-form-message error/);
  // Case + stages are created in one transaction; the older fallback leaves a
  // findable note instead of silently orphaning a case with no stages.
  assert.match(cases, /create_case_with_stages/);
  assert.match(cases, /Incomplete intake: stages were not saved/);
  assert.match(cases, /catch \(error\)[\s\S]*saveAddBtn\.disabled = false/);
});

test('Save and Add Another creates separate cases while keeping shared doctor and dates', () => {
  assert.match(cases, /id="save-add-case">Save &amp; Add Another/);
  assert.match(cases, /const isSaveAndAdd = e\.submitter\?\.id === 'save-add-case'/);
  assert.match(cases, /document\.getElementById\('f-patient'\)\.value = ''/);
  assert.match(cases, /document\.getElementById\('f-notes'\)\.value = ''/);
  assert.match(cases, /document\.getElementById\('f-tray'\)\.value = ''/);
  assert.match(cases, /stagesList\.replaceChildren\(\);\s*addStage\(\)/);
  assert.match(cases, /saveAddBtn\.textContent = 'Save & Add Another'/);
  assert.match(cases, /window\.location\.hash = '#\/cases'/);
  assert.match(styles, /\.case-form-message\.success/);
});

test('case intake captures arch and multiple FDI tooth numbers for each record', () => {
  assert.match(cases, /renderArchUnitFields\('f'\)/);
  assert.match(cases, /renderArchUnitFields\('e', c\.arch \?\? '', c\.tooth_units \?\? \[\]\)/);
  assert.match(cases, /arch:\s+archUnits\.arch\(\)/);
  assert.match(cases, /tooth_units:\s+archUnits\.units\(\)/);
  assert.match(cases, /One or more selected teeth are not in the upper arch/);
  assert.match(cases, /Tooth units · FDI/);
  assert.match(cases, /archUnits\.reset\(\)/);
});

test('adding a case stage moves keyboard focus to its case type', () => {
  assert.match(cases, /function addStage\(focusNewStage = false\)/);
  assert.match(cases, /if \(focusNewStage\) row\.querySelector\('\.stage-type'\)\?\.focus\(\)/);
  assert.match(cases, /getElementById\('add-stage'\)\.onclick = \(\) => addStage\(true\)/);
  assert.match(cases, /aria-label="Remove this stage"/);
});

test('case-entry changes are cache-busted in the application route loader and stylesheet', () => {
  assert.match(app, /pages\/cases\.js\?v=20270102-any-active-tray/);
  assert.match(html, /assets\/js\/app\.js\?v=20270102-any-active-tray/);
  assert.match(html, /refinements\.css\?v=20261220-blue-light-logo/);
});
