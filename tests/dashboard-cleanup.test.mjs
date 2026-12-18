import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../assets/js/pages/dashboard.js', import.meta.url), 'utf8');
const [styles, refinements] = await Promise.all([
  readFile(new URL('../assets/css/dashboard-interactions.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/refinements.css', import.meta.url), 'utf8'),
]);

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

test('dashboard follow-up rows identify cases and empty overdue state does not stretch to list height', () => {
  assert.ok((page.match(/c\.patient_identifier \? ` · \$\{escapeHtml\(c\.patient_identifier\)\}` : ''/g) || []).length >= 2);
  assert.match(refinements, /\.attention-grid \{ align-items:start;/);
  assert.match(refinements, /\.attention-grid \.dash-empty \{ padding:9px 2px; text-align:left;/);
});

test('delivery calendar shows a dot per case and opens the selected date in the side panel', () => {
  assert.match(page, /function calendarDeliveriesByDate\(cases, month\)/);
  assert.match(page, /\['delivered', 'complete'\]\.includes\(item\.status\)\) continue;/);
  assert.match(page, /data-dashboard-calendar-month="-1"/);
  assert.match(page, /data-dashboard-calendar-date="\$\{dateKey\}"/);
  assert.match(page, /'<i><\/i>'\.repeat\(visibleDots\)/);
  assert.match(page, /data-dashboard-open="\$\{selectedFilter\}"/);
  assert.match(page, /openDashboardPanel\(dashboardFilterTitle\(filter\), filter\)/);
  assert.match(page, /filter\.startsWith\('delivery:'\)/);
  assert.match(styles, /\.dash-calendar-weekdays,\s*\.dash-calendar-grid \{ display: grid; grid-template-columns: repeat\(7, minmax\(0, 1fr\)\)/);
  assert.match(styles, /@media \(max-width: 860px\)[\s\S]*?\.dash-calendar-card \{ padding: 15px/);
});
