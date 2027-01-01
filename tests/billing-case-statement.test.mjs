import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../assets/js/pages/billing.js', import.meta.url), 'utf8');

test('billing filters on case received date and supports Indian financial-year ranges', () => {
  assert.match(source, /\.gte\('received_date', start\)/);
  assert.match(source, /\.lte\('received_date', end\)/);
  assert.match(source, /financialYearRange/);
  assert.match(source, /\$\{startYear\}-04-01/);
  assert.match(source, /\$\{Number\(startYear\) \+ 1\}-03-31/);
  assert.match(source, /id="b-financial-year"/);
  assert.match(source, /const firstOfMonth = \(\) => `\$\{today\(\)\.slice\(0, 7\)\}-01`/);
});

test('downloadable statement includes each case date, patient ID, workflow/invoice status, individual cost, monthly totals, and FY total', () => {
  assert.match(source, /Download case statement/);
  assert.match(source, /head: \[\['Received', 'Patient ID', 'Case \/ stages', 'Case status', 'Invoice status', 'Cost'\]\]/);
  assert.match(source, /subtotal · \$\{monthCases\.length\} case/);
  assert.match(source, /financialYear \? `\$\{fyLabel\} total` : 'Period total'/);
  assert.match(source, /showHead: 'everyPage'/);
  assert.match(source, /Page \$\{page\} of \$\{pageCount\}/);
});
