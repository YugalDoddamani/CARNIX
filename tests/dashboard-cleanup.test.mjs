import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../assets/js/pages/dashboard.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('../assets/css/dashboard-interactions.css', import.meta.url), 'utf8');

test('dashboard keeps a clear title and primary action without transient greeting or eyebrow copy', () => {
  assert.match(page, /<h2>Dashboard<\/h2>/);
  assert.match(page, /href="#\/cases\/new">New case<\/a>/);
  assert.doesNotMatch(page, /workspace-eyebrow|Good (?:morning|afternoon|evening)|Your bench at a glance/);
  assert.doesNotMatch(page, /\p{Extended_Pictographic}/u);
});

test('dashboard mobile layouts constrain rows and detail content to the viewport', () => {
  assert.match(styles, /\.dash-header,[\s\S]*?\.dash-detail-case\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%/);
  assert.match(styles, /@media \(max-width: 600px\)[\s\S]*?\.dash-row \{ display: grid; grid-template-columns: minmax\(0, 1fr\) auto/);
  assert.match(styles, /\.dash-panel-content \{ overflow-x: hidden; \}/);
});

test('dashboard delivery calendar marks active cases by due date and lists cases for a selected day', () => {
  assert.match(page, /function calendarDeliveriesByDate\(cases, month\)/);
  assert.match(page, /\['delivered', 'complete'\]\.includes\(item\.status\)\) continue;/);
  assert.match(page, /data-dashboard-calendar-month="-1"/);
  assert.match(page, /data-dashboard-calendar-date="\$\{dateKey\}"/);
  assert.match(page, /dash-calendar-case[\s\S]*?data-dashboard-case-id=/);
  assert.match(page, /filter\.startsWith\('delivery:'\)/);
  assert.match(styles, /\.dash-calendar-grid \{ display: grid; grid-template-columns: repeat\(7, minmax\(0, 1fr\)\)/);
  assert.match(styles, /@media \(max-width: 860px\)[\s\S]*?\.dash-calendar-layout \{ grid-template-columns: minmax\(0, 1fr\)/);
});
