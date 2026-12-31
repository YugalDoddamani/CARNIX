import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

const [
  finance, pl, dashboard, cases, billing, board, agent,
  caseMigration, deliveryMigration, indexHtml, resetHtml, app,
] = await Promise.all([
  read('assets/js/finance.js'),
  read('assets/js/pages/pl.js'),
  read('assets/js/pages/dashboard.js'),
  read('assets/js/pages/cases.js'),
  read('assets/js/pages/billing.js'),
  read('assets/js/pages/production-board.js'),
  read('assets/js/pages/delivery-agent.js'),
  read('sql/20261227090000_case_write_rpcs_and_archive.sql'),
  read('sql/20261227091000_delivery_failure_and_stop_outcomes.sql'),
  read('index.html'),
  read('reset-password.html'),
  read('assets/js/app.js'),
]);

test('money reports read the payment ledger, never the retired case flag', () => {
  assert.match(finance, /from\('payments'\)/);
  assert.match(finance, /entry_type === 'refund' \? -1 : 1/);
  assert.match(finance, /payment\.status !== 'confirmed'/);
  assert.match(finance, /invoice_payment_summaries/);
  assert.doesNotMatch(finance, /payment_status/);

  for (const page of [pl, dashboard, cases, billing]) {
    assert.doesNotMatch(page, /payment_status/);
  }
  assert.doesNotMatch(pl, /\.eq\('payment_status', true\)/);
  assert.match(pl, /loadInvoiceLedger\(\)/);
  assert.match(pl, /summariseLedger\(/);
  assert.match(dashboard, /loadOutstanding\(\)/);
});

test('a case and its stages are written in one transaction', () => {
  assert.match(caseMigration, /CREATE OR REPLACE FUNCTION public\.create_case_with_stages/);
  assert.match(caseMigration, /CREATE OR REPLACE FUNCTION public\.update_case_with_stages/);
  assert.match(caseMigration, /DELETE FROM public\.case_stages WHERE case_id = p_case_id;/);
  assert.match(caseMigration, /This case is already on an invoice; its stages cannot be changed/);

  assert.match(cases, /supabase\.rpc\('create_case_with_stages'/);
  assert.match(cases, /supabase\.rpc\('update_case_with_stages'/);
  // The old edit path deleted every saved stage before it knew the new rows
  // would insert; stage replacement now happens inside the function.
  assert.doesNotMatch(cases, /\.from\('case_stages'\)\s*\.delete\(\)/);
  assert.match(cases, /Incomplete intake: stages were not saved/);
});

test('cases are archived instead of deleted, and archived cases leave the working lists', () => {
  assert.match(caseMigration, /ADD COLUMN IF NOT EXISTS archived_at timestamptz/);
  assert.match(caseMigration, /FUNCTION public\.archive_case\(p_case_id uuid, p_reason text/);
  assert.match(caseMigration, /FUNCTION public\.restore_case\(p_case_id uuid\)/);
  assert.match(caseMigration, /'case\.archived'/);

  assert.doesNotMatch(cases, /\.from\('cases'\)\s*\.delete\(\)/);
  assert.match(cases, /supabase\.rpc\('archive_case'/);
  assert.match(cases, /supabase\.rpc\('restore_case'/);
  assert.match(cases, /data-filter="archived"/);
  assert.match(cases, /is\('archived_at', null\)/);
  assert.match(dashboard, /filter\(c => !c\.archived_at\)/);
  assert.match(billing, /if \(archiveSupported\) query = query\.is\('archived_at', null\)/);
  assert.match(cases, /Showing the \$\{CASE_LIST_LIMIT\} most recent cases/);
});

test('technicians see the arch and tooth units on their own work cards', () => {
  const myWork = board.slice(board.indexOf('function renderMyWork()'), board.indexOf('function renderCaseCard'));
  assert.match(myWork, /archSummary\(item\)/);
  assert.match(myWork, /prod-case-arch-units/);
});

test('quality check can send a case back to production', () => {
  assert.match(board, /data-qc-bulk-return/);
  assert.match(board, /data-qc-return-case/);
  assert.match(board, /p_status: 'in-production'/);
  assert.match(board, /update_production_status_bulk/);
});

test('a delivery agent can record a failed delivery without inventing a success', () => {
  assert.match(deliveryMigration, /'completed', 'failed'\)\)/);
  assert.match(deliveryMigration, /CREATE OR REPLACE FUNCTION public\.fail_delivery_stop/);
  assert.match(deliveryMigration, /delivery_status = 'failed', delivery_note = v_reason/);
  // Completing the rest of the route must not overwrite a recorded failure.
  assert.match(deliveryMigration, /CASE WHEN delivery_status IN \('assigned', 'in-progress'\) THEN 'completed' ELSE delivery_status END/);
  assert.match(deliveryMigration, /NOT IN \('completed', 'failed'\)/);

  assert.match(agent, /data-stop-fail/);
  assert.match(agent, /supabase\.rpc\('fail_delivery_stop'/);
  assert.match(agent, /failed \? 'Could not deliver' : 'Ready to complete'/);
});

test('a forgotten password can be reset from the sign-in page', () => {
  assert.match(indexHtml, /id="forgot-password"/);
  assert.match(indexHtml, /resetPasswordForEmail\(email, \{ redirectTo \}\)/);
  assert.match(indexHtml, /\/reset-password\.html/);
  assert.match(resetHtml, /updateUser\(\{ password \}\)/);
  assert.match(resetHtml, /minlength="8"/);
});

test('the changed pages are cache-busted so the fixes actually reach the browser', () => {
  const cacheVersions = {
    cases: '20261228-patient-identity',
    dashboard: '20261227-fixes',
    pl: '20261227-fixes',
    'production-board': '20261228-reception-assignment',
    'delivery-agent': '20261227-fixes',
    billing: '20261228-case-statement',
  };
  for (const [page, version] of Object.entries(cacheVersions)) {
    assert.match(app, new RegExp(`pages/${page}\\.js\\?v=${version}`));
  }
});

// The money maths is the riskiest new code, so it gets a behavioural test:
// the file is loaded with its Supabase import removed and fed a fake ledger.
async function loadFinance() {
  const source = (await read('assets/js/finance.js'))
    .replace(/^import .*$/m, '')
    .replace(/if \(typeof window !== 'undefined'\) \{[\s\S]*?\n\}\n/, '')
    .replace(/^export /gm, '');
  return new Function(`${source}\nreturn { summariseLedger, monthKey, roundMoney };`)();
}

test('ledger summary counts receipts by month, honours refunds and legacy paid invoices', async () => {
  const { summariseLedger, monthKey } = await loadFinance();
  assert.equal(monthKey('2026-03-04T10:00:00Z'), '2026-03');

  const ledger = {
    invoices: [
      { id: 'a', total: 1000, status: 'unpaid', generated_at: '2026-03-04T10:00:00Z' },
      { id: 'b', total: 500, status: 'paid', generated_at: '2026-02-01T10:00:00Z' },
      { id: 'void', total: 900, status: 'void', generated_at: '2026-03-06T10:00:00Z' },
    ],
    summaries: new Map([
      ['a', { outstanding_amount: 300, is_legacy_paid: false }],
      ['b', { outstanding_amount: 0, is_legacy_paid: true }],
      ['void', { outstanding_amount: 0, is_legacy_paid: false }],
    ]),
    payments: [
      { amount: 600, entry_type: 'payment', status: 'confirmed', created_at: '2026-03-10T10:00:00Z' },
      { amount: 400, entry_type: 'payment', status: 'pending', created_at: '2026-03-11T10:00:00Z' },
      { amount: 100, entry_type: 'refund', status: 'confirmed', created_at: '2026-04-02T10:00:00Z' },
      { amount: 50, entry_type: 'payment', status: 'confirmed', created_at: '2025-12-31T10:00:00Z' },
    ],
  };

  const summary = summariseLedger(ledger, 2026);
  const month = key => summary.months.find(m => m.key === key);

  assert.equal(month('2026-02').billed, 500);
  assert.equal(month('2026-02').collected, 500, 'legacy paid invoice counts once, in its invoice month');
  assert.equal(month('2026-03').billed, 1000, 'voided invoices are not billed');
  assert.equal(month('2026-03').collected, 600, 'only confirmed payments count');
  assert.equal(month('2026-04').collected, -100, 'refunds reduce collections');
  assert.equal(summary.billed, 1500);
  assert.equal(summary.collected, 1000);
  assert.equal(summary.outstanding, 300, 'outstanding comes from the invoice summary, not from case flags');
  assert.equal(summary.outstandingCount, 1);
});
