import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [variables, html, installStyles, workflowStyles, dispatchStyles, refinementStyles] = await Promise.all([
  readFile(new URL('../assets/css/variables.css', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/pwa.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/phase2.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/dispatch-planner.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/refinements.css', import.meta.url), 'utf8'),
]);

test('dark theme follows the Jet Black, Bold Blue, Light Blue, and Soft White palette', () => {
  const darkTheme = variables.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(darkTheme, /--bg:\s*#0D0D0D/i);
  assert.match(darkTheme, /--brand-blue:\s*#1E466B/i);
  assert.match(darkTheme, /--accent-blue:\s*#67BAF4/i);
  assert.match(darkTheme, /--soft-white:\s*#FAFAFA/i);
  assert.match(darkTheme, /--surface:\s*color-mix\(in srgb, #1E466B 20%, #0D0D0D\)/i);
  assert.match(darkTheme, /--text:\s*#FAFAFA/i);
  assert.match(darkTheme, /rgb\(0 0 0 \/ 58%\)/);
  assert.match(variables, /\.btn-primary,[\s\S]*?background: var\(--brand-blue\)/);
  assert.match(html, /variables\.css\?v=20261218-jet-black-blue-palette/);
  assert.match(installStyles, /--install-surface: color-mix\(in srgb, #1E466B 20%, #0D0D0D\)/);
  assert.match(installStyles, /--install-primary: #1E466B/);
  assert.match(workflowStyles, /background:#1E466B;color:#FAFAFA/);
  assert.match(dispatchStyles, /background:#0D0D0D/);
  assert.match(refinementStyles, /\.sidebar-brand img \{\s*filter: brightness\(0\) saturate\(100%\) invert\(22%\) sepia\(25%\) saturate\(1240%\) hue-rotate\(168deg\)/);
  assert.match(refinementStyles, /:root\[data-theme="dark"\] \.sidebar-brand img/);
});
