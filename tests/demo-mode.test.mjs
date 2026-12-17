import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getDemoState, resetDemoState, isDemoModeEnabled, setDemoModeEnabled } from '../assets/js/demo-mode.js';

const values = new Map();
globalThis.localStorage = {
  getItem: key => values.has(key) ? values.get(key) : null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: key => values.delete(key),
};
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, options = {}) { super(type); this.detail = options.detail; }
};
globalThis.window = new EventTarget();

test('demo mode is a local browser preference and does not call Supabase', async () => {
  const source = await readFile(new URL('../assets/js/demo-mode.js', import.meta.url), 'utf8');
  let announced = null;
  window.addEventListener('carnix:demo-mode-changed', event => { announced = event.detail.enabled; }, { once: true });
  assert.equal(isDemoModeEnabled(), false);
  assert.equal(setDemoModeEnabled(true), true);
  assert.equal(isDemoModeEnabled(), true);
  assert.equal(announced, true);
  assert.doesNotMatch(source, /import[^\n]*supabase|supabase\.|fetch\s*\(/i);
});

test('demo mode gate and Control Panel entry expose only the isolated workbench', async () => {
  const [app, controlPanel] = await Promise.all([
    readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../assets/js/pages/control-panel.js', import.meta.url), 'utf8'),
  ]);
  assert.match(app, /isDemoModeEnabled\(\) && !\['demo', 'control-panel'\]\.includes\(key\)/);
  assert.match(app, /key === 'demo' && !isDemoModeEnabled\(\)/);
  assert.match(app, /wireDemoWorkbench\(\)/);
  assert.match(controlPanel, /data-tab="testing"/);
  assert.match(controlPanel, /Enable test mode on this browser/);
  assert.match(controlPanel, /if \(isDemoModeEnabled\(\)\)/);
  assert.match(controlPanel, /live CARNIX admin settings and account controls are hidden/);
});

test('demo workbench seeds six synthetic cases across the workflow and can reset locally', () => {
  values.clear();
  const initial = getDemoState();
  assert.equal(initial.cases.length, 6);
  assert.deepEqual(new Set(initial.cases.map(item => item.status)), new Set(['in-queue', 'received', 'in-production', 'quality-check', 'ready-for-dispatch']));
  assert.ok(initial.cases.every(item => item.id.startsWith('DEMO-')));
  assert.equal(initial.route, null);
  initial.cases[0].status = 'delivered';
  values.set('carnix-demo-workbench-v1', JSON.stringify(initial));
  const reset = resetDemoState();
  assert.equal(reset.cases[0].status, 'in-queue');
  assert.equal(reset.route, null);
});
