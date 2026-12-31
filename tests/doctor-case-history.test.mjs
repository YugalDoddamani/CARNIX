import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../assets/js/pages/doctor-directory.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/workspace.css', import.meta.url), 'utf8');

test('doctor profiles expose a dedicated case history linked by doctor ID', () => {
  assert.match(source, /data-doctor-history="\$\{esc\(doctor\.id\)\}"/);
  assert.match(source, /\.eq\('doctor_id', doctor\.id\)/);
  assert.match(source, /received_date,patient_identifier,status,remake_type,remake_reason,case_stages/);
  assert.match(source, /CASE_HISTORY_PAGE_SIZE = 20/);
});

test('doctor history supports patient-ID search, pagination, and narrow-screen layout', () => {
  assert.match(source, /data-history-search/);
  assert.match(source, /data-history-page="prev"/);
  assert.match(source, /data-history-page="next"/);
  assert.match(source, /query\.range\(start, start \+ CASE_HISTORY_PAGE_SIZE - 1\)/);
  assert.match(css, /\.doctor-history-tools/);
  assert.match(css, /@media\(max-width:620px\)[\s\S]*?\.doctor-history-tools/);
});
