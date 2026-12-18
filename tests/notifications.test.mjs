import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, app, moduleSource, styles] = await Promise.all([
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/notifications.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/notifications.css', import.meta.url), 'utf8'),
]);

test('global notification drawer is accessible and integrated into the authenticated app shell', () => {
  assert.match(html, /id="notifications-trigger"[^>]+aria-controls="notifications-panel"/);
  assert.match(html, /id="notifications-panel" role="dialog" aria-modal="true"/);
  assert.match(html, /id="notifications-list" aria-live="polite"/);
  assert.match(app, /initializeNotifications\(\{ id: session\.user\.id, role: user\.role \}\)/);
  assert.match(app, /notifications\.js\?v=20261218-global-drawer/);
});

test('feed combines recent issue tickets with delivery route activity and uses the existing RLS checks', () => {
  assert.match(moduleSource, /from\('issue_tickets'\)/);
  assert.match(moduleSource, /from\('delivery_runs'\)/);
  assert.match(moduleSource, /const title = completed \? 'Delivery completed'/);
  assert.match(moduleSource, /New issue ticket raised/);
  assert.match(moduleSource, /Issue needs attention/);
  assert.match(moduleSource, /delivery_runs.*updated_at/s);
  assert.match(moduleSource, /carnix:tickets-changed/);
  assert.match(moduleSource, /carnix:data-changed/);
  assert.match(moduleSource, /REFRESH_MS = 45_000/);
  assert.match(moduleSource, /localStorage\.setItem\(seenStorageKey\(\)/);
});

test('notification drawer is a responsive right-side panel with theme-aware unread indicators', () => {
  assert.match(styles, /\.notifications-panel \{ position:fixed/);
  assert.match(styles, /transform:translateX\(102%\)/);
  assert.match(styles, /\.notifications-panel\.is-open \{ transform:translateX\(0\)/);
  assert.match(styles, /\.notifications-count/);
  assert.match(styles, /:root\[data-theme="dark"\] \.notifications-panel/);
  assert.match(styles, /@media\(max-width:600px\)/);
});
