import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [board, migration, app, html, trayGuardFix] = await Promise.all([
  readFile(new URL('../assets/js/pages/production-board.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261217160000_production_my_work_assignments.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261217180000_nest_reception_tray_guard.sql', import.meta.url), 'utf8'),
]);

test('Production My Work is derived from tasks assigned to the signed-in technician', () => {
  assert.match(board, /productionTasks\.filter\(task => task\.assigned_to === currentUserId/);
  assert.match(board, /data-board-view="mine"/);
  assert.match(board, /Your assigned production tasks/);
  assert.match(board, /data-my-task-status="in-progress"/);
  assert.match(board, /data-my-task-status="completed"/);
  assert.match(board, /data-my-task-block/);
  assert.match(board, /blocked_reason: reason\.trim\(\)/);
  assert.match(board, /\.update\(\{ status: myTaskStatus\.dataset\.myTaskStatus, blocked_reason: null \}\)/);
});

test('Only Admin and Management can list technicians and assign case work', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.list_production_technicians\(\)/);
  assert.match(migration, /IF NOT public\.can_manage_operations\(\) THEN/);
  assert.match(migration, /SELECT u\.id, u\.name[\s\S]*WHERE u\.role='tech'/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.assign_production_case/);
  assert.match(migration, /Choose a technician/);
  assert.match(migration, /UPDATE public\.production_tasks[\s\S]*SET assigned_to=p_technician_id/);
  assert.match(migration, /Technicians may update only the progress of tasks assigned to them/);
  assert.match(migration, /OLD\.assigned_to=auth\.uid\(\)/);
  assert.match(migration, /NEW\.assigned_to IS NOT DISTINCT FROM OLD\.assigned_to/);
  assert.match(board, /supabase\.rpc\('assign_production_case'/);
  assert.match(board, /supabase\.rpc\('list_production_technicians'/);
});

test('Technician task updates retain state guards and case-only trigger fields are nested safely', () => {
  assert.match(migration, /to_jsonb\(NEW\)-'status'-'blocked_reason'-'started_at'-'completed_at'-'updated_at'/);
  assert.match(migration, /to_jsonb\(OLD\)-'status'-'blocked_reason'-'started_at'-'completed_at'-'updated_at'/);
  assert.match(migration, /existing audit triggers record it/i);
  assert.match(trayGuardFix, /IF TG_TABLE_NAME='cases' THEN[\s\S]*NEW\.tray_id IS DISTINCT FROM OLD\.tray_id[\s\S]*END IF;/);
  assert.match(app, /20261217-production-qc-templates/);
  assert.match(html, /20261217-production-qc-templates/);
});
