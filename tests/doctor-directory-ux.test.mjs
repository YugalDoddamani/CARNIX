import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [page, styles, migration] = await Promise.all([
  readFile(new URL('../assets/js/pages/doctor-directory.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/workspace.css', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261220130000_doctor_directory_contact_fields.sql', import.meta.url), 'utf8'),
]);

test('doctor directory module parses before the application router imports it', () => {
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../assets/js/pages/doctor-directory.js', import.meta.url))]);
});

test('doctor directory supports searching by doctor and the new clinic contact fields', () => {
  assert.match(page, /id="doctor-directory-search" type="search"/);
  assert.match(page, /doctorSearchText = doctor => .*clinic_phone.*city/s);
  assert.match(page, /card\.dataset\.doctorSearchText\.includes\(doctorSearch\)/);
  assert.match(page, /data-doctor-add/);
  assert.match(page, /data-doctor-edit=/);
});

test('doctor add/edit uses a right-side case-style drawer with optional clinic and map details', () => {
  assert.match(page, /doctor-directory-panel-backdrop/);
  assert.match(page, /doctor-directory-panel" role="dialog" aria-modal="true"/);
  assert.match(page, /name="clinic_name" maxlength="160"/);
  assert.match(page, /name="clinic_phone" type="tel"/);
  assert.match(page, /name="city" maxlength="120"/);
  assert.match(page, /name="address" rows="3"/);
  assert.match(page, /name="maps_url" type="url"/);
  assert.match(page, /name="latitude" type="number"/);
  assert.match(page, /name="longitude" type="number"/);
  assert.match(page, /name="name" maxlength="160" autocomplete="name" value=\"\$\{val\('name'\)\}\" \/>/);
  assert.doesNotMatch(page, /name="name"[^>]*required/);
  assert.match(page, /Every field is optional/);
  assert.match(page, /<use href="\/assets\/icons\/onyx\.svg#close"\/>/);
  assert.match(styles, /\.doctor-directory-panel-backdrop \{ position:fixed/);
  assert.match(styles, /\.doctor-directory-panel \{ display:flex; width:min\(680px,100%\)/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS clinic_phone text NULL/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS city text NULL/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS maps_url text NULL/);
  assert.match(migration, /ALTER COLUMN name DROP NOT NULL/);
  assert.match(migration, /IF v_name IS NOT NULL THEN/);
  assert.match(migration, /save_doctor_profile\(uuid,text,text,text,double precision,double precision,text,text,text\)/);
});
