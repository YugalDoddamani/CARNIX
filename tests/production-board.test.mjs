import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [board, migration, latestReviewMigration, technicianGuardMigration, bulkMigration, appHtml, css, workflowMigration, detail, app, qcBulkMigration, casePage, refinementsCss] = await Promise.all([
  readFile(new URL('../assets/js/pages/production-board.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261216195649_admin_management_qc_override_and_production_lane.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261216195721_qc_override_latest_review_guard.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261216195931_technician_qc_required_before_dispatch_ready.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261216201618_qc_trigger_guard_and_bulk_production_actions.sql', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/production-board.css', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261219120000_production_intake_start_and_qc_issue_hold.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/production.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261220120000_qc_bulk_pass_and_issue_reviews.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/refinements.css', import.meta.url), 'utf8'),
]);

test('production board shows the work queues and moves cases into QC before ready', () => {
  assert.match(board, /title: 'To start'/);
  assert.match(board, /title: 'In production'/);
  assert.match(board, /title: 'Quality check'/);
  assert.match(app, /Ready for dispatch/);
  assert.match(board, /data-case-status="quality-check"/);
  assert.match(board, /View case/);
  assert.match(board, /data-case-inspector/);
  assert.match(board, /prod-inspector-workflow/);
  assert.match(board, /aria-current="step"/);
  assert.match(board, /data-close-case-inspector/);
  assert.match(board, /onyx\.svg#close/);
  assert.match(casePage, /case-detail-close/);
  assert.match(casePage, /onyx\.svg#close/);
  assert.match(refinementsCss, /#detail-close:hover/);
  assert.match(board, /renderProductionDetail/);
  assert.match(board, /submit_qc_pass_bulk/);
  assert.doesNotMatch(board, /data-case-status="ready-for-dispatch"/);
  assert.match(board, /quality-check.*quality-check/s);
  assert.match(board, /data-bulk-select-all/);
  assert.match(board, /Send to quality check \(\$\{toQc\.length\}\)/);
  assert.match(board, /update_production_status_bulk/);
  assert.match(bulkMigration, /p_status NOT IN \('in-production','quality-check'\)/);
  assert.match(bulkMigration, /IF v_role='delivery_agent' AND TG_TABLE_NAME='cases' AND TG_OP='UPDATE' THEN/);
  assert.match(bulkMigration, /IF OLD\.status='ready-for-dispatch' AND NEW\.status='delivered'/);
  assert.match(bulkMigration, /v_expected>100/);
  assert.match(bulkMigration, /SECURITY INVOKER/);
  assert.match(bulkMigration, /GRANT EXECUTE ON FUNCTION public\.update_production_status_bulk/);
  assert.match(css, /prod-bulk-bar/);
  assert.match(css, /prod-qc-issue-card/);
  assert.match(css, /prod-qc-bulk-bar/);
  assert.match(css, /prod-lane-cases \{ max-height: none; overflow: visible; \}/);
  assert.match(css, /\.prod-action \{ min-height: 44px/);
  assert.match(appHtml, /production-board\.css/);
});

test('QC override is a separate audited action limited to Admin and Management', () => {
  assert.match(board, /canReviewQc = \(\) => \['admin', 'management'\]/);
  assert.match(board, /showConfirm\('This releases the case without a standard QC pass/);
  assert.doesNotMatch(board, /window\.confirm/);
  assert.match(board, /p_reason: reason\.trim\(\)/);
  assert.match(migration, /outcome IN \('passed','failed','requires-review','overridden'\)/);
  assert.match(migration, /Only Admin or Management can override a QC review/);
  assert.match(migration, /length\(v_reason\)<10/);
  assert.match(migration, /INSERT INTO public\.qc_reviews/);
  assert.match(migration, /UPDATE public\.cases SET status='ready-for-dispatch'/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.override_qc_review/);
  assert.match(latestReviewMigration, /latest_review\.outcome IN \('passed','overridden'\)/);
  assert.match(latestReviewMigration, /Use the authorized QC override action/);
});

test('Technicians can send finished work to QC but cannot use the administrative override', () => {
  assert.match(board, /canStartWork = \(\) => \['tech', 'admin', 'management'\]/);
  assert.match(board, /canReviewQc = \(\) => \['admin', 'management'\]/);
  assert.match(app, /const canDispatch = \['admin', 'management', 'reception', 'dispatcher'\]\.includes\(role\)/);
  assert.match(board, /data-case-status="quality-check"/);
  assert.match(migration, /NEW\.status=''quality-check''/);
  assert.match(migration, /coalesce\(v_role,''\) NOT IN \('admin','management'\)/);
  assert.match(technicianGuardMigration, /v_old := ' OR \(OLD\.status=''in-production'' AND NEW\.status=''ready-for-dispatch''\)'/);
  assert.match(technicianGuardMigration, /EXECUTE replace\(v_definition,v_old,''\)/);
});

test('Assigning a registered technician starts production and the fourth stage points to existing dispatch', () => {
  assert.match(board, /supabase\.rpc\('assign_production_case'/);
  assert.doesNotMatch(board, /Start production/);
  assert.doesNotMatch(board, /Mark received/);
  assert.match(app, /workspace-tool-link/);
  assert.match(app, /Ready for dispatch/);
  assert.match(app, /stage\.key === 'dispatch' \? '#\/dispatch'/);
  assert.match(board, /Tray \$\{esc\(item\.dispatch_trays\.tray_code\)\}/);
  assert.match(board, /select\('id,received_date,doctor_name,patient_name,patient_identifier,unit_code,delivery_date,status,arch,tooth_units,tray_id,dispatch_trays\(tray_code\)/);
  assert.doesNotMatch(detail, /Start production/);
  assert.doesNotMatch(detail, /Assign to me/);
  assert.match(workflowMigration, /NEW\.status IN \('received','in-production'\)/);
  assert.match(workflowMigration, /Failed and requires-review outcomes intentionally remain in quality-check/);
  assert.match(workflowMigration, /IF p_outcome = 'passed' THEN[\s\S]*ready-for-dispatch/);
  assert.doesNotMatch(workflowMigration, /p_outcome = 'failed'[\s\S]*SET status = 'in-production'/);
});

test('Production list avoids an unqualified id order beside embedded case-stage ids', () => {
  const casesQueryStart = board.indexOf(".select('id,received_date");
  const detailCasesQueryStart = detail.indexOf(".select('id,received_date");
  const casesQuery = board.slice(casesQueryStart, board.indexOf('.range(', casesQueryStart));
  const detailCasesQuery = detail.slice(detailCasesQueryStart, detail.indexOf('.range(', detailCasesQueryStart));
  assert.match(casesQuery, /case_stages\(id,/);
  assert.doesNotMatch(casesQuery, /\.order\('id'/);
  assert.match(detailCasesQuery, /case_stages\(id,/);
  assert.doesNotMatch(detailCasesQuery, /\.order\('id'/);
});

test('QC bulk pass and issue notation are transactional, role-guarded, and individually audited', () => {
  assert.match(board, /isQcSelectable\(item\)/);
  assert.match(board, /selectedQcCases\(\)/);
  assert.match(board, /data-qc-bulk-pass/);
  assert.match(board, /data-qc-bulk-review/);
  assert.match(board, /submit_qc_issue_reviews/);
  assert.match(qcBulkMigration, /CREATE OR REPLACE FUNCTION public\.submit_qc_pass_bulk/);
  assert.match(qcBulkMigration, /CREATE OR REPLACE FUNCTION public\.submit_qc_issue_reviews/);
  assert.match(qcBulkMigration, /NOT public\.can_manage_operations\(\)/);
  assert.match(qcBulkMigration, /Bulk QC pass/);
  assert.match(qcBulkMigration, /Issue reported/);
  assert.match(qcBulkMigration, /UPDATE public\.cases SET status = 'ready-for-dispatch'/);
  assert.match(qcBulkMigration, /FOR UPDATE/);
});
