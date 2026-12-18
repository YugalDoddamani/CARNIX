import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [page, styles] = await Promise.all([
  readFile(new URL('../assets/js/pages/doctor-directory.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/workspace.css', import.meta.url), 'utf8'),
]);

test('doctor directory prioritizes saved clinics with searchable profiles and collapsed editing', () => {
  assert.match(page, /id="doctor-directory-search" type="search"/);
  assert.match(page, /data-doctor-card data-doctor-search-text=/);
  assert.match(page, /card\.dataset\.doctorSearchText\.includes\(doctorSearch\)/);
  assert.match(page, /<details class="doctor-profile-edit">/);
  assert.match(page, /<details class="doctor-directory-create">/);
  assert.match(page, /No profiles match\. Try a name, clinic, address, or code/);
  assert.match(styles, /\.doctor-directory-create\[open\] > \.doctor-profile-grid/);
  assert.match(styles, /\.doctor-profile-edit > summary:focus-visible/);
});
