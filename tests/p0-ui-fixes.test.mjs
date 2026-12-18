import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const [formatterSource, styles, refinements, app, expenses, reports, captureScript, billing, cases, dashboard, priceList, production, controlPanel] = await Promise.all([
  read('assets/js/formatting.js'),
  read('assets/css/variables.css'),
  read('assets/css/refinements.css'),
  read('assets/css/p0-workflow-fixes.css'),
  read('assets/js/pages/expenses.js'),
  read('assets/js/pages/pl.js'),
  read('snapshots/capture-app.mjs'),
  read('assets/js/pages/billing.js'),
  read('assets/js/pages/cases.js'),
  read('assets/js/pages/dashboard.js'),
  read('assets/js/pages/price-list.js'),
  read('assets/js/pages/production.js'),
  read('assets/js/pages/control-panel.js'),
]);
const { formatMoney } = await import(`data:text/javascript;base64,${Buffer.from(formatterSource).toString('base64')}`);

test('shared INR formatting uses Indian grouping, the rupee sign, and no decimal places', async () => {
  assert.equal(formatMoney(29700), '₹29,700');
  assert.equal(formatMoney(1234567.8), '₹12,34,568');
  assert.equal(formatMoney(Number.NaN), '₹0');
  for (const source of [billing, cases, dashboard, expenses, reports, priceList, production, controlPanel]) {
    assert.match(source, /formatMoney/);
    assert.doesNotMatch(source, /₹\$\{[^}]*toFixed/);
  }
  assert.match(styles, /Noto Sans Devanagari/);
  assert.match(refinements, /unicode-range:\s*U\+20B9/);
  assert.match(billing, /registerPdfCurrencyFont/);
  assert.match(billing, /PDF_CURRENCY_FONT_FAMILY/);
  const pdfFont = await readFile(new URL('../assets/fonts/noto-sans-devanagari-latin.ttf', import.meta.url));
  assert.equal(pdfFont.subarray(0, 4).toString('hex'), '00010000');
});

test('sidebar navigation scrolls independently while the user panel stays pinned', () => {
  assert.match(refinements, /\.sidebar-nav\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto/);
  assert.match(refinements, /\.sidebar-brand,\.sidebar-user\s*\{\s*flex:\s*0 0 auto/);
});

test('expense month filter has a visible Month label', () => {
  assert.match(expenses, /<label class="expense-month-filter"><span>Month<\/span><select id="exp-month"/);
  assert.match(expenses, /<option value="">All months<\/option>/);
  assert.match(app, /\.expense-month-filter/);
});

test('financial report handles no-data and unavailable-chart states and scrolls its monthly table', () => {
  assert.match(reports, /No data yet for this year/);
  assert.match(reports, /Chart unavailable\. Refresh to try again\./);
  assert.match(reports, /pl-monthly-table-wrap/);
  assert.match(app, /\.pl-monthly-table-wrap \.pl-table \{ min-width: 600px; \}/);
  assert.match(app, /pl-monthly-scroll-hint/);
});

test('screenshot capture loads Chart.js instead of blanking external scripts', () => {
  assert.match(captureScript, /node_modules\/chart\.js\/dist\/chart\.umd\.js/);
  assert.match(captureScript, /chart\.js@4\.4\.1\/dist\/chart\.umd\.min\.js/);
});
