import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [board, migration, app, html, production] = await Promise.all([
  readFile(new URL('../assets/js/pages/production-board.js', import.meta.url), 'utf8'),
  readFile(new URL('../sql/20261217170000_qc_checklist_templates.sql', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/pages/production.js', import.meta.url), 'utf8'),
]);

test('QC reviews load configured checks by case type and retain template version in the immutable snapshot', () => {
  assert.match(board, /supabase\.rpc\('list_qc_checklist_templates'\)/);
  assert.match(board, /row\.case_type\.toLowerCase\(\) === caseType\.toLowerCase\(\)/);
  assert.match(board, /template_case_type: row\.dataset\.templateCaseType, template_version: Number\(row\.dataset\.templateVersion\)/);
  assert.match(board, /input\.readOnly = true/);
  assert.match(board, /No templates yet\. Add a case type/);
  assert.match(board, /Define the checks your lab performs for each case type/);
  assert.match(production, /Template: \$\{escapeHTML\(check\.template_case_type\)\} v/);
});

test('QC checklist editing is restricted, validated, and versioned without overwriting prior reviews', () => {
  assert.match(migration, /CREATE TABLE public\.qc_checklist_templates/);
  assert.match(migration, /CREATE UNIQUE INDEX qc_checklist_templates_one_active_type_uq/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.save_qc_checklist_template/);
  assert.match(migration, /NOT public\.can_manage_operations\(\)/);
  assert.match(migration, /between 1 and 30 checks/i);
  assert.match(migration, /length\(btrim\(v_item#>>'\{\}'\)\)>160/);
  assert.match(migration, /max\(t\.version\),0\)\+1/);
  assert.match(migration, /UPDATE public\.qc_checklist_templates SET is_active=false/);
  assert.match(migration, /INSERT INTO public\.qc_checklist_templates/);
  assert.match(board, /supabase\.rpc\('save_qc_checklist_template'/);
  assert.match(board, /Saving creates a new version/);
  assert.match(app, /production-board\.js\?v=20261212-production-stage-redesign/);
  assert.match(html, /app\.js\?v=20261212-production-stage-redesign/);
});
