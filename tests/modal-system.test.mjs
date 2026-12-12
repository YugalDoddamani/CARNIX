import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const pages = [
  'billing', 'cases', 'control-panel', 'data-tools', 'expenses', 'inventory', 'price-list', 'production',
];
const sources = await Promise.all(pages.map(name =>
  readFile(new URL(`../assets/js/pages/${name}.js`, import.meta.url), 'utf8')
));
const css = await readFile(new URL('../assets/css/modal-system.css', import.meta.url), 'utf8');
const dialogs = await readFile(new URL('../assets/js/modal-dialogs.js', import.meta.url), 'utf8');
const expensePage = sources[pages.indexOf('expenses')];

test('expense form exposes only One time and EMI, with no paid-from, frequency, or asset controls', () => {
  assert.match(expensePage, /const PAYMENT_TYPES = \['One time', 'EMI'\]/);
  assert.doesNotMatch(expensePage, /x-paid-from|x-frequency|x-is-asset|paid_from:/);
  assert.doesNotMatch(expensePage, /PAYMENT_TYPES = .*Recurring/);
});

test('expense updates preserve legacy payment/asset/account fields unless intentionally changed', () => {
  assert.match(expensePage, /if \(!exp \|\| paymentTypeChanged\) payload\.payment_type/);
  assert.doesNotMatch(expensePage, /payload\.(paid_from|frequency|is_asset)/);
});

test('page confirmation, alert, and prompt interactions use the shared modal helpers', () => {
  for (const source of sources) {
    assert.match(source, /modal-dialogs\.js/);
    assert.doesNotMatch(source, /(?<![\w.])(?:confirm|alert|prompt)\(/);
  }
  assert.match(dialogs, /export function showAlert/);
  assert.match(dialogs, /export function showConfirm/);
  assert.match(dialogs, /export function showPrompt/);
});

test('shared modal stylesheet normalizes every dialog surface and responsive actions', () => {
  assert.match(css, /\.case-modal,[\s\S]*?\.p2-modal/);
  assert.match(css, /\.app-native-dialog/);
  assert.match(css, /\.install-dialog/);
  assert.match(css, /\.dash-panel/);
  assert.match(css, /@media \(max-width: 640px\)/);
  assert.match(css, /\.app-dialog-actions/);
});
