import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [variables, html, installStyles, workflowStyles] = await Promise.all([
  readFile(new URL('../assets/css/variables.css', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/pwa.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/phase2.css', import.meta.url), 'utf8'),
]);

test('dark theme uses the requested Unexis midnight, navy, blue, white, and black palette', () => {
  const darkTheme = variables.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(darkTheme, /--bg:\s*#030923/i);
  assert.match(darkTheme, /--surface:\s*#041A53/i);
  assert.match(darkTheme, /--primary:\s*#0059FF/i);
  assert.match(darkTheme, /--text:\s*#FFFFFF/i);
  assert.match(darkTheme, /rgb\(0 0 0 \/ 48%\)/);
  assert.match(html, /variables\.css\?v=20261212-unexis-dark-palette/);
  assert.match(installStyles, /--install-surface: #041A53/);
  assert.match(installStyles, /--install-primary: #0059FF/);
  assert.match(workflowStyles, /:root\[data-theme="dark"\] \.p2-message/);
});
