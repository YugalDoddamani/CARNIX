import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [board, migration, latestReviewMigration, technicianGuardMigration, appHtml, css] = await Promise.all([
  readFile(new URL('../assets/js/pages/production-board.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261216195649_admin_management_qc_override_and_production_lane.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261216195721_qc_override_latest_review_guard.sql', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261216195931_technician_qc_required_before_dispatch_ready.sql', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/production-board.css', import.meta.url), 'utf8'),
]);

test('production board shows the work queues and moves cases into QC before ready', () => {
  assert.match(board, /title: 'To start'/);
  assert.match(board, /title: 'In production'/);
  assert.match(board, /title: 'Quality check'/);
  assert.match(board, /title: 'Ready for dispatch'/);
  assert.match(board, /data-case-status="quality-check"/);
  assert.match(board, /Open case details/);
  assert.match(board, /renderProductionDetail/);
  assert.match(board, /submit_qc_review/);
  assert.doesNotMatch(board, /data-case-status="ready-for-dispatch"/);
  assert.match(board, /quality-check.*quality-check/s);
  assert.match(css, /prod-lane/);
  assert.match(css, /data-mobile-stage/);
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
  assert.match(board, /data-case-status="quality-check"/);
  assert.match(migration, /NEW\.status=''quality-check''/);
  assert.match(migration, /coalesce\(v_role,''\) NOT IN \('admin','management'\)/);
  assert.match(technicianGuardMigration, /v_old := ' OR \(OLD\.status=''in-production'' AND NEW\.status=''ready-for-dispatch''\)'/);
  assert.match(technicianGuardMigration, /EXECUTE replace\(v_definition,v_old,''\)/);
});
