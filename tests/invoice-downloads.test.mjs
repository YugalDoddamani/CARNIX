import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../assets/js/pages/billing.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8');

test('saved invoices stay in the history and expose a direct PDF download action', () => {
  assert.match(page, /async function loadInvoices\(\)[\s\S]*?\.range\(page \* 1000, \(page \+ 1\) \* 1000 - 1\)/);
  assert.match(page, /data-action="download" data-id=/);
  assert.match(page, /renderPagination\(page, 'invoice-history'\)/);
  assert.match(page, /async function downloadInvoicePdf\(inv\)/);
});

test('saving an invoice refreshes the persistent history without forcing an immediate download', () => {
  const start = page.indexOf('// Save as invoice');
  const end = page.indexOf('// Saved invoice downloads', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const saveFlow = page.slice(start, end);
  assert.match(saveFlow, /await loadInvoices\(\)/);
  assert.match(saveFlow, /renderHistory\(\)/);
  assert.match(saveFlow, /invoicePage = 1/);
  assert.doesNotMatch(saveFlow, /doc\.save\(/);
  assert.match(saveFlow, /rpc\('create_invoice_atomic'/);
  assert.match(app, /billing\.js\?v=20261220-smile-studio-short-link/);
});

test('invoice action menu is positioned beside the row kebab rather than a fixed page corner', async () => {
  const styles = await readFile(new URL('../assets/css/app.css', import.meta.url), 'utf8');
  assert.match(page, /openInvoiceMenu\(inv, actionButton\)/);
  assert.match(page, /function openInvoiceMenu\(inv, anchorEl\)/);
  assert.match(page, /anchor\.right - sheetWidth/);
  assert.match(page, /anchor\.bottom \+ gap/);
  assert.match(page, /anchor\.top - sheetHeight - gap/);
  assert.match(page, /invoice-kebab-menu-root/);
  assert.match(styles, /\.invoice-kebab-menu-root \.kebab-sheet \{ position: fixed/);
  assert.doesNotMatch(styles, /\.invoice-kebab-menu-root \.kebab-sheet \{[^}]*top: 80px/);
});

test('invoice preview validates the date range, announces loading state, and ignores stale responses', () => {
  assert.match(page, /if \(start > end\)/);
  assert.match(page, /Choose a From date on or before the To date/);
  assert.match(page, /let refreshSequence = 0/);
  assert.match(page, /if \(sequence !== refreshSequence\) return/);
  assert.match(page, /aria-live="polite" aria-busy="false"/);
  assert.match(page, /setAttribute\('aria-busy', 'true'\)/);
});
