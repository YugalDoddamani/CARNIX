import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, html, css, tickets, migration, controlPanel, inventory, cases, production, dispatch] = await Promise.all([
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/issue-center.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/tickets.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261216000000_management_and_issue_tickets.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/control-panel.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/inventory.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/production-board.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/dispatch.js', import.meta.url), 'utf8'),
]);

test('Management has operational and finance access while protected admin routes remain admin-only', () => {
  assert.match(migration, /role IN \('admin','management','tech','reception','dispatcher'\)/);
  assert.match(app, /managementOnly:\s*true/);
  assert.match(app, /route\.managementOnly && !\['admin', 'management'\]/);
  assert.match(app, /route\.adminOnly && user\.role !== 'admin'/);
  assert.match(html, /href="#\/control-panel" class="nav-item admin-only"/);
  assert.match(html, /href="#\/price-list" class="nav-item admin-only"/);
  assert.match(html, /href="#\/billing" class="nav-item management-only"/);
  assert.match(controlPanel, /value="management"/);
  assert.match(inventory, /\['admin', 'management'\]\.includes\(document\.body\.dataset\.role\)/);
  assert.match(cases, /can-manage-operations/);
  assert.match(production, /'tech', 'admin', 'management'/);
  assert.match(dispatch, /'admin','management','reception','dispatcher'/);
});

test('issue center keeps staff tickets private and routes team visibility to Management/Admin', () => {
  assert.match(migration, /created_by=auth\.uid\(\) OR public\.can_manage_operations\(\)/);
  assert.match(migration, /CREATE POLICY issue_tickets_management_update/);
  assert.match(migration, /issue_ticket_comments_visible_ticket_read/);
  assert.match(migration, /''admin'', ''management'', ''reception''/);
  assert.match(migration, /create_issue_ticket/);
  assert.match(migration, /add_issue_ticket_comment/);
  assert.match(migration, /TKT-/);
  assert.match(tickets, /Send to Management/);
  assert.match(tickets, /My tickets/);
  assert.match(tickets, /Team inbox/);
  assert.match(tickets, /issue-workspace/);
  assert.match(tickets, /issue-ticket-row/);
  assert.match(tickets, /role="dialog"/);
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) minmax\(300px, 370px\)/);
  assert.match(tickets, /create_issue_ticket/);
  assert.match(tickets, /add_issue_ticket_comment/);
  assert.match(tickets, /resolution note before resolving or closing/i);
  assert.match(app, /data-ticket-count/);
  assert.match(html, /href="#\/tickets"/);
  assert.match(css, /overflow-wrap: ?anywhere/);
});

test('notifications use a compact side drawer while Activity Log and confirmed logout remain', () => {
  assert.doesNotMatch(html, /href="#\/notifications"|data-route="notifications"/);
  assert.match(html, /id="notifications-trigger"/);
  assert.match(html, /id="notifications-panel"/);
  assert.doesNotMatch(app, /#\/notifications|['"]notifications['"]\s*:/i);
  assert.match(html, /href="#\/activity-log"/);
  assert.match(app, /'activity-log':/);
  assert.match(html, /class="logout-icon"/);
  assert.match(app, /window\.confirm\('Are you sure you want to sign out of CARNIX\?'\)/);
});
