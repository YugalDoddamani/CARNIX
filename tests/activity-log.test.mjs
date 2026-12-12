import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../sql/20261212230000_activity_audit_log.sql', import.meta.url), 'utf8');
const page = await readFile(new URL('../assets/js/pages/activity-log.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8');
const shell = await readFile(new URL('../app.html', import.meta.url), 'utf8');

test('activity audit stores actor, timestamp, operation, changed fields, and row snapshots', () => {
  for (const field of ['occurred_at', 'actor_id', 'actor_name', 'table_name', 'record_id', 'operation', 'changed_fields', 'old_data', 'new_data']) {
    assert.match(migration, new RegExp(`\\b${field}\\b`));
  }
  for (const table of ['cases', 'case_stages', 'case_events', 'expenses', 'inventory', 'inventory_movements', 'price_list', 'invoices', 'invoice_items', 'users', 'settings', 'production_tasks', 'qc_reviews', 'dispatches', 'dispatch_items']) {
    assert.match(migration, new RegExp(`activity_audit_${table}`));
  }
});

test('activity audit is append-only for clients, admin-readable, and redacts settings values', () => {
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.activity_audit_log FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /FOR SELECT TO authenticated USING \(public\.is_admin\(\)\)/);
  assert.match(migration, /jsonb_build_object\('redacted', true\)/);
  assert.match(migration, /auth\.uid\(\)/);
});

test('admin Activity log route and navigation expose searchable history with detail expansion', () => {
  assert.match(app, /'activity-log':\s*\{[^}]*adminOnly:\s*true/s);
  assert.match(app, /wireActivityLog\(\)/);
  assert.match(shell, /href="#\/activity-log" class="nav-item admin-only"/);
  assert.match(shell, /href="#\/activity-log" data-route="activity-log" role="menuitem"/);
  assert.match(page, /activity_audit_log/);
  assert.match(page, /activity-search/);
  assert.match(page, /activity-table/);
  assert.match(page, /activity-operation/);
  assert.match(page, /<details class="activity-diff"/);
  assert.match(page, /latest \$\{FETCH_LIMIT\} events/);
  assert.match(page, /escapeHtml/);
});
