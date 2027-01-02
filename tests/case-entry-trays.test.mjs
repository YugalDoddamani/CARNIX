import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [cases, app] = await Promise.all([
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
]);

test('Case intake and edit list all active trays with current occupancy and no day-label filter', () => {
  assert.match(cases, /function trayOptions\(selectedId = '', includeInactiveSelection = false, currentCaseId = ''\)/);
  assert.match(cases, /const options = caseTrays\.filter\(tray => tray\.active\)/);
  assert.match(cases, /activeTrayCases\.filter\(item => item\.tray_id === tray\.id && item\.id !== currentCaseId\)\.length/);
  assert.match(cases, /\$\{escapeHtml\(tray\.tray_code\)\} \$\{occupancy\}/);
  assert.match(cases, /const occupancy = tray\.active \? `\[\$\{occupied\}\] cases`/);
  assert.match(cases, /const full = used >= 30 && tray\.id !== selectedId/);
  assert.doesNotMatch(cases.slice(cases.indexOf('function trayOptions'), cases.indexOf('const FDI_UPPER_UNITS')), /day_of_month|delivery_date/);
  assert.match(cases, /<select id="f-tray">\$\{trayOptions\(''\)\}/);
  assert.match(cases, /<select id="e-tray">\$\{trayOptions\(c\.tray_id \?\? '', true, c\.id\)\}/);
  assert.match(cases, /Choose any active tray/);
  assert.match(cases, /trayOptions\(''\)/);
  assert.match(cases, /data-minimum-working-days/);
  assert.match(cases, /Assigned tray[\s\S]*?Optional/);
  assert.doesNotMatch(cases, /intakeDelivery\?\.addEventListener|editDelivery\?\.addEventListener/);
});

test('Bulk tray filing also offers every active tray while retaining capacity safeguards', () => {
  assert.match(cases, /const availableTrays = caseTrays\.filter\(t => t\.active\)/);
  assert.match(cases, /activeTrayCases\.filter\(c\s*=>\s*c\.tray_id===t\.id\)\.length/);
  assert.match(cases, /\[\$\{occupied\}\] cases/);
  assert.match(cases, /Select up to 30 cases per tray/);
  assert.match(cases, /Select cases and an active tray/);
});

test('Case page cache key is bumped for the all-active-trays selector', () => {
  assert.match(app, /pages\/cases\.js\?v=20270102-any-active-tray/);
});
