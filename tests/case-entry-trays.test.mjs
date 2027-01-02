import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [cases, app] = await Promise.all([
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
]);

test('Case entry lists every active tray for the delivery day with remaining capacity', () => {
  assert.match(cases, /caseTrays\.filter\(tray => tray\.active && Number\(tray\.day_of_month\) === day\)/);
  assert.match(cases, /activeTrayCases\.filter\(item => item\.tray_id === tray\.id[\s\S]*item\.delivery_date === deliveryDate && item\.id !== currentCaseId/);
  assert.match(cases, /\$\{used\}\/30 used · \$\{remaining\} left/);
  assert.match(cases, /const full = matchesDay && used >= 30/);
  assert.match(cases, /No active tray marked for day \$\{day\}/);
  assert.match(cases, /data-minimum-working-days/);
  assert.match(cases, /Assigned tray[\s\S]*?Optional/);
  assert.match(cases, /Choose any active tray marked for the estimated delivery day/);
});

test('Tray options refresh when delivery date changes and case edits preserve their current tray', () => {
  assert.match(cases, /intakeDelivery\?\.addEventListener\('change',[\s\S]*trayOptions\(keep, false, intakeDelivery\.value\)/);
  assert.match(cases, /editDelivery\?\.addEventListener\('change',[\s\S]*trayOptions\(keep, true, editDelivery\.value, c\.id\)/);
  assert.match(cases, /trayOptions\(c\.tray_id \?\? '', true, c\.delivery_date \?\? '', c\.id\)/);
  assert.match(app, /pages\/cases\.js\?v=20270102-day-tray-selector/);
});
