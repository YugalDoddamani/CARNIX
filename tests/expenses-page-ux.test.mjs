import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../assets/js/pages/expenses.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8');

test('expenses filters expose accessible pressed state, labels, and a functional month selector', () => {
  assert.match(page, /aria-pressed="\$\{activeCategory === 'all'\}"/);
  assert.match(page, /aria-label="Search expenses"/);
  assert.match(page, /<label class="expense-month-filter"><span>Month<\/span><select id="exp-month"/);
  assert.match(page, /monthInput\?\.addEventListener\('change'/);
  assert.match(page, /c\.setAttribute\('aria-pressed', String\(selected\)\)/);
  assert.match(app, /expenses\.js\?v=20261219-expenses-ux/);
});

test('expenses distinguish empty and filtered-empty states and offer a clear-filters action', () => {
  assert.match(page, /No expenses yet/);
  assert.match(page, /No matching expenses/);
  assert.match(page, /data-clear-expense-filters/);
  assert.match(page, /activeCategory = 'all';[\s\S]*?activeMonth = '';[\s\S]*?searchQuery = ''/);
  assert.match(page, /chip\.setAttribute\('aria-pressed', String\(selected\)\)/);
});
