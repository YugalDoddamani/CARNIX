import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../assets/js/pages/control-panel.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8');

test('Control Panel tabs expose selected state, tab panels, and keyboard navigation', () => {
  assert.match(page, /role="tablist" aria-label="Control Panel sections"/);
  assert.match(page, /role="tab" aria-selected="true"/);
  assert.match(page, /role="tabpanel" aria-labelledby="cp-tab-overview"/);
  assert.match(page, /event\.key === 'ArrowRight'/);
  assert.match(page, /event\.key === 'ArrowLeft'/);
  assert.match(page, /event\.key === 'Home'/);
  assert.match(page, /event\.key === 'End'/);
  assert.match(page, /item\.setAttribute\('aria-selected', String\(selected\)\)/);
  assert.match(app, /control-panel\.js\?v=20261219-control-tabs/);
});
