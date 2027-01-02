import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [board, css, html] = await Promise.all([
  readFile(new URL('../assets/js/pages/production-board.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/production-board.css', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
]);

test('Production workspace centers compact layouts for one case, two cases, or an empty stage', () => {
  assert.match(board, /<div class="prod-lane-cases">\$\{rows\.map\(renderCaseCard\)\.join\(''\) \|\| `<div class="prod-lane-empty"/);
  assert.match(css, /@media \(min-width: 801px\) \{[\s\S]*?\.prod-workspace:has\(\.prod-stage-content \.prod-lane-cases > \.prod-case-card:only-child\)/);
  assert.match(css, /\.prod-workspace:has\(\.prod-stage-content \.prod-lane-cases > \.prod-lane-empty:only-child\)/);
  assert.match(css, /\.prod-workspace:has\(\.prod-stage-content \.prod-lane-cases > \.prod-case-card:only-child\)[\s\S]*?width: min\(100%, 980px\)/);
  assert.match(css, /\.prod-workspace:has\(\.prod-stage-content \.prod-lane-cases > \.prod-case-card:nth-child\(2\):last-child\)\s*\{\s*width: min\(100%, 1160px\);\s*margin-inline: auto;\s*grid-template-columns: minmax\(0, 1fr\) 246px;/);
  assert.match(css, /\.prod-lane-cases > \.prod-case-card:nth-child\(2\):last-child[\s\S]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /@media \(max-width: 800px\)\s*\{\s*\.prod-workspace \{ grid-template-columns: minmax\(0,1fr\); \}/);
  assert.match(html, /production-board\.css\?v=20270102-sparse-production-stage/);
});
