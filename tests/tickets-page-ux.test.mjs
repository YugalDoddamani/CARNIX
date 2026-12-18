import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../assets/js/pages/tickets.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('../assets/css/issue-center.css', import.meta.url), 'utf8');
const html = await readFile(new URL('../app.html', import.meta.url), 'utf8');

test('issue ticket inbox supports accessible search and status filtering without losing the draft form', () => {
  assert.match(page, /id="issue-ticket-search"/);
  assert.match(page, /id="issue-ticket-status"/);
  assert.match(page, /addEventListener\('input',[\s\S]*?ticketSearch = event\.target\.value/);
  assert.match(page, /addEventListener\('change',[\s\S]*?ticketStatusFilter = event\.target\.value/);
  assert.match(page, /Clear search and filters/);
  assert.match(styles, /\.issue-ticket-filters/);
  assert.match(html, /issue-center\.css\?v=20261219-ticket-filters/);
  assert.match(app, /tickets\.js\?v=20261219-ticket-filters/);
});
