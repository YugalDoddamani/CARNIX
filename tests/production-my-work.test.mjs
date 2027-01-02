import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [board, migration, app, html, trayGuardFix, privacyMigration, appCss, archMigration, receptionAssignment, ambiguousIdFix, assignmentStartFix] = await Promise.all([
  readFile(new URL('../assets/js/pages/production-board.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261217160000_production_my_work_assignments.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261217180000_nest_reception_tray_guard.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261218120000_technician_production_only_access.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/app.css', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261218134000_case_arch_tooth_units.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261228120000_reception_technician_assignment.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20270102063007_fix_production_technician_list_ambiguous_id.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20270102063444_fix_production_assignment_task_start.sql', import.meta.url), 'utf8'),
]);

test('Production My Work is derived from tasks assigned to the signed-in technician', () => {
  assert.match(board, /productionTasks\.filter\(task => task\.assigned_to === currentUserId/);
  assert.match(board, /data-board-view="mine"/);
  assert.match(board, /Your assigned production tasks/);
  assert.match(board, /data-my-task-status="in-progress"/);
  assert.match(board, /data-my-task-status="completed"/);
  assert.match(board, /data-my-task-block/);
  assert.match(board, /supabase\.rpc\('get_my_production_work'\)/);
  assert.match(archMigration, /RETURNS TABLE\([\s\S]*arch text, tooth_units text\[\]/);
  assert.match(board, /arch: row\.arch, tooth_units: row\.tooth_units/);
  assert.match(board, /boardView = 'mine'/);
  assert.doesNotMatch(board, /Start task/);
  assert.doesNotMatch(board, /Assign to me/);
  assert.doesNotMatch(board, /Receive case/);
  assert.match(board, /currentRole\(\) === 'tech' \? '' :/);
  assert.match(board, /blocked_reason: reason\.trim\(\)/);
  assert.match(board, /\.update\(\{ status: myTaskStatus\.dataset\.myTaskStatus, blocked_reason: null \}\)/);
});

test('Only Admin, Management, and Reception can list technicians and assign case work', () => {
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
  assert.match(board, /\['admin', 'management', 'reception'\]\.includes\(currentRole\(\)\)/);
  assert.match(receptionAssignment, /coalesce\(v_role,''\) NOT IN \('admin','management','reception'\)/);
  assert.match(ambiguousIdFix, /SELECT u\.role INTO v_role[\s\S]*WHERE u\.id = auth\.uid\(\)/);
  assert.match(ambiguousIdFix, /SELECT u\.id, u\.name[\s\S]*WHERE u\.role = 'tech'[\s\S]*ORDER BY lower\(u\.name\), u\.id/);
  assert.doesNotMatch(ambiguousIdFix.slice(ambiguousIdFix.indexOf('$function$'), ambiguousIdFix.lastIndexOf('$function$')), /\b(?:SELECT|WHERE)\s+(?:id|role|name)\b/);
  assert.match(receptionAssignment, /carnix\.production_assignment/);
  assert.match(receptionAssignment, /Reception may change only technician assignment/);
});

test('Technician assignment starts a task through the guarded production transition', () => {
  assert.match(assignmentStartFix, /NEW\.status <> 'pending'[\s\S]*NEW\.status <> 'in-progress' OR NOT coalesce\(v_assignment_actor, false\)/);
  assert.match(assignmentStartFix, /current_setting\('carnix\.production_assignment', true\) = 'on'/);
  assert.match(assignmentStartFix, /actor\.role IN \('admin', 'management', 'reception'\)/);
  assert.match(assignmentStartFix, /technician\.role = 'tech'/);
  assert.match(assignmentStartFix, /IF NEW\.status = 'in-progress' THEN[\s\S]*NEW\.started_at := coalesce\(NEW\.started_at, now\(\)\)/);
  assert.match(assignmentStartFix, /SET assigned_to = p_technician_id,[\s\S]*status = CASE WHEN task\.status = 'blocked' THEN 'blocked' ELSE 'in-progress' END/);
  assert.doesNotMatch(assignmentStartFix.slice(assignmentStartFix.indexOf('CREATE OR REPLACE FUNCTION public.assign_production_case'), assignmentStartFix.indexOf('$function$;', assignmentStartFix.indexOf('CREATE OR REPLACE FUNCTION public.assign_production_case'))), /started_at\s*=/);
  assert.match(assignmentStartFix, /VALUES \(p_case_id, 'Production work', v_position, 'in-progress', p_technician_id, auth\.uid\(\)\)/);
});

test('Technician task updates retain state guards and case-only trigger fields are nested safely', () => {
  assert.match(migration, /to_jsonb\(NEW\)-'status'-'blocked_reason'-'started_at'-'completed_at'-'updated_at'/);
  assert.match(migration, /to_jsonb\(OLD\)-'status'-'blocked_reason'-'started_at'-'completed_at'-'updated_at'/);
  assert.match(migration, /existing audit triggers record it/i);
  assert.match(trayGuardFix, /IF TG_TABLE_NAME='cases' THEN[\s\S]*NEW\.tray_id IS DISTINCT FROM OLD\.tray_id[\s\S]*END IF;/);
  assert.match(app, /production-board\.js\?v=20261212-ambiguous-id-fix/);
  assert.match(html, /app\.js\?v=20261212-production-dispatch-fixes/);
  assert.match(html, /dispatch-planner\.css\?v=20261212-dispatch-ui-2/);
});


test('Technicians are confined to their own production work and cannot read financial or dispatch data', () => {
  assert.match(app, /user\.role === 'tech' && !\['production','inventory'\]\.includes\(key\)/);
  assert.match(app, /document\.body\.classList\.toggle\('is-tech', user\.role === 'tech'\)/);
  assert.match(app, /role === 'tech'[\s\S]*get_my_production_work/);
  assert.match(appCss, /body\.is-tech \.nav-item:not\(\[data-route=\"production\"\]\):not\(\[data-route=\"inventory\"\]\)/);
  assert.match(privacyMigration, /CREATE OR REPLACE FUNCTION public\.get_my_production_work/);
  assert.match(privacyMigration, /WHERE pt\.assigned_to=auth\.uid\(\)/);
  assert.match(privacyMigration, /cases_read_non_tech_non_delivery/);
  assert.match(privacyMigration, /production_tasks_scoped_read/);
  assert.match(privacyMigration, /assigned_to=auth\.uid\(\)/);
  assert.match(privacyMigration, /dispatches_non_tech_read/);
  assert.match(privacyMigration, /dispatch_items_non_tech_read/);
  assert.doesNotMatch(privacyMigration.slice(privacyMigration.indexOf('CREATE OR REPLACE FUNCTION public.get_my_production_work'), privacyMigration.indexOf('$function$;')), /payment_status|invoice_id|dispatch_ref|dispatch_id/);
});
