import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [board, app, html, production, css] = await Promise.all([
  readFile(new URL('../assets/js/pages/production-board.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/production.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/workspace.css', import.meta.url), 'utf8'),
]);

test('Quality check supports bulk pass and opens an individual issue-note page for selected cases', () => {
  assert.match(board, /data-qc-bulk-pass/);
  assert.match(board, /data-qc-bulk-review/);
  assert.match(board, /supabase\.rpc\('submit_qc_pass_bulk'/);
  assert.match(board, /supabase\.rpc\('submit_qc_issue_reviews'/);
  assert.match(board, /Record an issue/);
  assert.match(board, /saved separately in every case/);
  assert.match(board, /name="issue_summary"/);
  assert.match(board, /Case-specific detail/);
  assert.match(board, /data-qc-reason=/);
  assert.match(board, /Failed checks/);
  assert.doesNotMatch(board, /Review quality/);
  assert.doesNotMatch(board, /prod-qc-modal/);
  assert.match(production, /qc-review=\$\{encodeURIComponent\(item\.id\)\}/);
  assert.doesNotMatch(production, /p2-qc-form/);
});

test('The collapsible panel is production-specific, open by default, and exposes stage shortcuts plus collapsed icons', () => {
  assert.match(app, /assistantIsOpen = savedAssistantState \? savedAssistantState === 'open' : true/);
  assert.match(app, /workspace-tools-unavailable/);
  assert.match(app, /workspace-collapsed-tools/);
  assert.match(app, /workspace-tool-links/);
  assert.match(app, /Ready for dispatch/);
  assert.match(app, /productionStages/);
  assert.match(html, /Toggle page tools panel/);
  assert.match(html, /workspace-collapsed-tools/);
  assert.match(html, /workspace-tools-unavailable/);
  assert.match(css, /workspace-context-collapsed \.workspace-assistant \{ display: block/);
  assert.match(css, /workspace-collapsed-tool/);
  assert.match(css, /workspace-tool-link/);
  assert.match(app, /production-board\.js\?v=20261212-ambiguous-id-fix/);
  assert.match(html, /app\.js\?v=20261212-production-dispatch-fixes/);
});
