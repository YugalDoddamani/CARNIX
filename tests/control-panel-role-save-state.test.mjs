import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../assets/js/pages/control-panel.js', import.meta.url), 'utf8');

test('Control Panel lists role permission defaults and starts role saves disabled', () => {
  assert.match(source, /const ROLE_PERMISSIONS = \{/);
  assert.match(source, /management: \[[^\]]*Invoices and Billing/);
  assert.match(source, /No Price List, Expenses, Financial Reports/);
  assert.match(source, /data-action="save-role"[^>]*disabled/);
  assert.match(source, /aria-live="polite">Role unchanged/);
});

test('Role changes announce unsaved, saved, and failed outcomes accessibly', () => {
  assert.match(source, /Unsaved role change — save to apply these permissions/);
  assert.match(source, /Saved · \$\{ROLE_LABELS\[newRole\]/);
  assert.match(source, /Could not save: \$\{error\.message\}/);
  assert.match(source, /dataset\.savedRole = newRole/);
});
