import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [cases, app, styles] = await Promise.all([
  readFile(new URL('../assets/js/pages/cases.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/refinements.css', import.meta.url), 'utf8'),
]);

test('case filters expose pressed state and the search input has an explicit accessible name', () => {
  assert.match(cases, /data-filter="all" aria-pressed="\$\{activeFilter === 'all'\}"/);
  assert.match(cases, /setAttribute\('aria-pressed', String\(selected\)\)/);
  assert.match(cases, /aria-label="Search cases by doctor, case type, or patient reference"/);
  assert.match(cases, /s\.case_type \?\? ''\} \$\{s\.label \?\? ''\}/);
});

test('empty search results offer a one-action reset for search and filters', () => {
  assert.match(cases, /No matching cases/);
  assert.match(cases, /data-clear-case-filters/);
  assert.match(cases, /activeFilter = 'all';[\s\S]*?searchQuery = '';[\s\S]*?search\?\.focus\(\)/);
  assert.match(styles, /\.case-empty-state \.btn-ghost \{ min-height:40px; \}/);
});

test('case list UX assets are cache-busted', () => {
  assert.match(app, /pages\/cases\.js\?v=20261212-case-inspector-onyx-close/);
});
