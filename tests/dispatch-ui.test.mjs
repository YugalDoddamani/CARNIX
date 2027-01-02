import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [dispatch, plannerCss, html] = await Promise.all([
  readFile(new URL('../assets/js/pages/dispatch.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/dispatch-planner.css', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
]);

test('Dispatch route conflicts and route builder stay readable without horizontal overflow', () => {
  assert.match(dispatch, /dispatch-route-conflict[\s\S]*role="alert"/);
  assert.match(plannerCss, /\.dispatch-task-board \.dispatch-route-conflict\s*\{[\s\S]*display:\s*block;[\s\S]*width:\s*100%;[\s\S]*overflow-wrap:\s*anywhere;/);
  assert.match(plannerCss, /\.dispatch-task-board \.dispatch-route-builder\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
  assert.match(plannerCss, /@media \(max-width:\s*900px\)\s*\{\s*\.dispatch-task-board \.dispatch-route-builder \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(plannerCss, /\.dispatch-task-board \.dispatch-wizard-body[\s\S]*overflow:\s*visible;/);
  assert.match(html, /dispatch-planner\.css\?v=20261212-dispatch-ui-2/);
});
