import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../assets/js/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../sql/20261228100000_management_finance_access_boundary.sql', import.meta.url), 'utf8');
const caseEntryMigration = readFileSync(new URL('../sql/20261228140000_management_case_entry_boundary.sql', import.meta.url), 'utf8');

test('Management keeps invoice access but Expenses and financial reports are Admin-only routes', () => {
  assert.match(app, /'billing':\s*\{[^}]*managementOnly:\s*true/);
  assert.match(app, /'expenses':\s*\{[^}]*adminOnly:\s*true/);
  assert.match(app, /'pl':\s*\{[^}]*adminOnly:\s*true/);
  assert.match(html, /href="#\/billing" class="nav-item management-only"/);
  assert.match(html, /href="#\/expenses" class="nav-item admin-only"/);
  assert.match(html, /href="#\/pl" class="nav-item admin-only"/);
});

test('Management finance exclusions and price-backed intake boundary are enforced server-side', () => {
  assert.match(migration, /CREATE POLICY expenses_admin_all[\s\S]*?USING \(public\.is_admin\(\)\)[\s\S]*?WITH CHECK \(public\.is_admin\(\)\)/);
  assert.match(migration, /price_list_management_boundary_read[\s\S]*?u\.role <> 'management'/);
  assert.match(migration, /record_material_purchase/);
  assert.match(migration, /role IN \(''admin'',''management''\)/);
  assert.match(app, /can-enter-cases', \['admin', 'reception'\]/);
  assert.match(app, /caseEntryOnly && !\['admin', 'reception'\]/);
  assert.match(caseEntryMigration, /Only Admin or Reception can create a case intake record/);
  assert.match(caseEntryMigration, /create_case_with_stages/);
  assert.match(caseEntryMigration, /create_related_case_with_stages/);
});
