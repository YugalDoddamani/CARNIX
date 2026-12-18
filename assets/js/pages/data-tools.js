import { supabase } from '../supabase.js?v=20261212-ui';
import { showConfirm } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { notify } from '../ui-feedback.js?v=20261220-onyx-dismiss';
import {
  EXPORT_TABLES, IMPORT_FIELDS, IMPORT_ORDER, READ_ONLY_EXPORT_TABLES,
  TABLE_FIELDS, UUID_PATTERN, parseCSV, prepareImportRows, toCSV,
} from '../data-transfer.js?v=20261212-inventory-purchases-1';

const PAGE_SIZE = 500;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_IMPORT_ROWS = 20000;
const IMPORTABLE_TABLES = IMPORT_ORDER;
const TABLE_LABELS = {
  cases: 'Cases', case_stages: 'Case stages', inventory: 'Inventory', expenses: 'Expenses',
  price_list: 'Price list', production_tasks: 'Production tasks', qc_reviews: 'QC reviews',
  dispatches: 'Dispatches', dispatch_items: 'Dispatch items', case_events: 'Case activity events',
  inventory_movements: 'Inventory movement history',
};
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function tableOptions(tables, selected) {
  return tables.map(table => `<option value="${table}" ${table === selected ? 'selected' : ''}>${escapeHTML(TABLE_LABELS[table] || table)}</option>`).join('');
}

export async function renderDataTools() {
  return `<section class="data-tools-page">
    <header class="ops-page-heading"><div><span class="page-kicker">ADMINISTRATION / DATA</span><h1>Import & export</h1><p>Move CARNIX records in spreadsheet-friendly CSV or a complete JSON snapshot.</p></div></header>
    <aside class="data-tools-warning" role="note"><strong>Handle exports carefully.</strong> Files may contain patient identifiers, case notes, expenses, and operational history. Store them only in an approved, secure location. This page does not upload files to a third-party service.</aside>
    <section class="data-tools-card">
      <div class="data-tools-card-heading"><div><h2>Export records</h2><p>Exports run through an administrator-authorized database function.</p></div></div>
      <div class="data-tools-actions">
        <button id="data-export-json" type="button" class="btn-primary">Download full JSON snapshot</button>
        <label class="data-tools-control"><span>CSV table</span><select id="data-export-table">${tableOptions(EXPORT_TABLES, 'cases')}</select></label>
        <button id="data-export-csv" type="button" class="btn-ghost">Download selected CSV</button>
      </div>
      <p class="data-tools-help">JSON includes every listed non-billing table. Invoice tables and case payment/invoice-link fields are excluded. CSV is one table per file; spreadsheet formula-like text is escaped. JSON is the exact backup format for this scope.</p>
    </section>
    <section class="data-tools-card">
      <div class="data-tools-card-heading"><div><h2>Import records</h2><p>Preview before applying. Matching IDs are upserted; rows without IDs get a new ID.</p></div></div>
      <div class="data-tools-import-controls">
        <label class="data-tools-control"><span>Choose a file</span><input id="data-import-file" type="file" accept=".csv,.json,text/csv,application/json" /></label>
        <label class="data-tools-control"><span>CSV target table</span><select id="data-import-table">${tableOptions(IMPORTABLE_TABLES, 'cases')}</select></label>
        <button id="data-download-template" type="button" class="btn-ghost">Download CSV template</button>
      </div>
      <div class="data-tools-import-rules"><strong>Protected workflow data:</strong> case status and billing/payment fields cannot be overwritten. Imports may add or edit case stages and create/edit task descriptions, but cannot change task status, assignment, or timestamps. QC reviews, dispatches, dispatch items, case-event history, and inventory movement history are export-only. Nothing is deleted.</div>
      <div id="data-import-preview" class="data-import-preview" aria-live="polite"><p>Select a CSV or JSON file to validate it. Preview does not change database records.</p></div>
      <button id="data-import-apply" type="button" class="btn-primary" disabled>Apply validated import</button>
    </section>
    <div id="data-tools-message" class="data-tools-message" role="status" hidden></div>
  </section>`;
}

function download(contents, type, filename) {
  const blob = new Blob([contents], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function todayStamp() { return new Date().toISOString().slice(0, 10); }
function setMessage(message, type = '') {
  const region = document.getElementById('data-tools-message');
  if (!region) return;
  region.textContent = message;
  region.className = `data-tools-message ${type}`;
  region.hidden = !message;
}
function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.originalLabel = button.textContent;
    button.textContent = label;
  } else if (button.dataset.originalLabel) {
    button.textContent = button.dataset.originalLabel;
    delete button.dataset.originalLabel;
  }
  button.disabled = busy;
}

async function fetchExportTable(table) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase.rpc('admin_export_records', {
      p_table: table, p_offset: offset, p_limit: PAGE_SIZE,
    });
    if (error) throw new Error(`${TABLE_LABELS[table]}: ${error.message}`);
    if (!Array.isArray(data)) throw new Error(`Export RPC returned an invalid ${TABLE_LABELS[table]} page.`);
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return rows;
}

async function readExistingIds(table, ids) {
  const found = new Set();
  const unique = [...new Set(ids)];
  const chunks = [];
  for (let offset = 0; offset < unique.length; offset += 500) chunks.push(unique.slice(offset, offset + 500));
  for (let offset = 0; offset < chunks.length; offset += 4) {
    const pages = await Promise.all(chunks.slice(offset, offset + 4).map(ids => supabase.from(table).select('id').in('id', ids)));
    for (const { data, error } of pages) {
      if (error) throw new Error(`Could not check existing ${TABLE_LABELS[table]} IDs: ${error.message}`);
      for (const row of data ?? []) found.add(row.id);
    }
  }
  return found;
}

function parseInput(filename, text, csvTable) {
  const extension = filename.split('.').pop()?.toLowerCase();
  if (extension === 'csv') {
    if (!IMPORT_FIELDS[csvTable]) throw new Error('Choose a supported CSV target table.');
    const parsed = parseCSV(text);
    return { tables: { [csvTable]: parsed.records }, ignoredTables: [], source: 'CSV' };
  }
  if (extension !== 'json') throw new Error('Choose a .csv or .json file.');
  let packageData;
  try { packageData = JSON.parse(text); } catch (error) { throw new Error(`Invalid JSON: ${error.message}`); }
  if (!packageData || packageData.format !== 'carnix-data-export' || packageData.version !== 1 || !packageData.tables || typeof packageData.tables !== 'object' || Array.isArray(packageData.tables)) {
    throw new Error('This is not a supported CARNIX JSON export (format version 1).');
  }
  const tables = {};
  const ignoredTables = [];
  for (const [table, records] of Object.entries(packageData.tables)) {
    if (!Array.isArray(records)) throw new Error(`${table} must contain an array of records.`);
    if (IMPORT_FIELDS[table]) tables[table] = records;
    else if (records.length) ignoredTables.push({ table, count: records.length });
  }
  return { tables, ignoredTables, source: 'JSON' };
}

async function buildPlan(filename, text, csvTable) {
  const parsed = parseInput(filename, text, csvTable);
  const sourceTables = Object.entries(parsed.tables);
  const rowCount = sourceTables.reduce((sum, [, rows]) => sum + rows.length, 0);
  if (!rowCount) throw new Error('The selected file contains no importable records.');
  if (rowCount > MAX_IMPORT_ROWS) throw new Error(`This file has ${rowCount.toLocaleString()} importable rows; the current limit is ${MAX_IMPORT_ROWS.toLocaleString()}.`);

  const tablePlans = {};
  const errors = [];
  for (const table of IMPORT_ORDER) {
    const rows = parsed.tables[table];
    if (!rows?.length) continue;
    const ids = rows.map(row => row?.id).filter(value => value != null && value !== '').map(String).filter(value => UUID_PATTERN.test(value));
    const existingIds = ids.length ? await readExistingIds(table, ids) : new Set();
    const prepared = prepareImportRows(table, rows, existingIds);
    errors.push(...prepared.errors.map(error => `${TABLE_LABELS[table]}: ${error}`));
    tablePlans[table] = { ...prepared, sourceCount: rows.length };
  }

  // Check case references in the preview. The RPC repeats FK/constraint checks transactionally.
  const incomingCaseIds = new Set((tablePlans.cases?.ready ?? []).map(item => item.id));
  const refs = [];
  for (const item of tablePlans.case_stages?.ready ?? []) if (item.row.case_id) refs.push({ table: 'Case stages', row: item.id, id: item.row.case_id });
  for (const item of tablePlans.production_tasks?.ready ?? []) if (item.row.case_id) refs.push({ table: 'Production tasks', row: item.id, id: item.row.case_id });
  for (const item of tablePlans.cases?.ready ?? []) {
    if (item.row.remake_of_case_id && item.row.remake_of_case_id !== item.id) refs.push({ table: 'Cases', row: item.id, id: item.row.remake_of_case_id });
    if (item.row.remake_of_case_id === item.id) errors.push(`Cases: ${item.id} cannot be its own remake parent.`);
  }
  const existingCaseIds = refs.length ? await readExistingIds('cases', refs.map(ref => ref.id)) : new Set();
  for (const ref of refs) {
    if (!existingCaseIds.has(ref.id) && !incomingCaseIds.has(ref.id)) {
      errors.push(`${ref.table} row ${ref.row}: referenced case ${ref.id} does not exist and is not included in this import.`);
    }
  }
  return { source: parsed.source, tablePlans, ignoredTables: parsed.ignoredTables, errors, rowCount };
}

function renderPreview(plan) {
  const sections = Object.entries(plan.tablePlans).map(([table, detail]) => {
    const unchanged = detail.sourceCount - detail.ready.length - detail.errors.length;
    return `<li><strong>${escapeHTML(TABLE_LABELS[table])}</strong><span>${detail.sourceCount} rows · ${detail.inserts} new · ${detail.updates} matching IDs${unchanged > 0 ? ` · ${unchanged} unchanged` : ''}</span></li>`;
  }).join('');
  const ignored = plan.ignoredTables.length
    ? `<div class="data-import-notice"><strong>Skipped export-only tables:</strong> ${plan.ignoredTables.map(item => `${escapeHTML(TABLE_LABELS[item.table] || item.table)} (${item.count})`).join(', ')}. History is not replayed.</div>` : '';
  const ignoredFields = [...new Set(Object.values(plan.tablePlans).flatMap(table => table.ignoredFields))];
  const ignoredFieldNotice = ignoredFields.length
    ? `<div class="data-import-notice">Protected or unsupported columns are excluded from the import: ${ignoredFields.map(escapeHTML).join(', ')}.</div>` : '';
  const problems = plan.errors.length
    ? `<div class="data-import-errors"><strong>${plan.errors.length} issue${plan.errors.length === 1 ? '' : 's'} need attention:</strong><ul>${plan.errors.slice(0, 8).map(error => `<li>${escapeHTML(error)}</li>`).join('')}</ul>${plan.errors.length > 8 ? `<p>And ${plan.errors.length - 8} more…</p>` : ''}</div>`
    : '<p class="data-import-valid">Validation passed. The import will run as one database transaction; no records will be deleted.</p>';
  return `<div class="data-import-summary"><strong>${plan.rowCount.toLocaleString()} source records · ${escapeHTML(plan.source)}</strong><ul>${sections}</ul>${ignored}${ignoredFieldNotice}${problems}</div>`;
}

export function wireDataTools() {
  if (!document.body.classList.contains('is-admin')) {
    window.location.hash = '';
    return;
  }
  const jsonButton = document.getElementById('data-export-json');
  const csvButton = document.getElementById('data-export-csv');
  const exportTable = document.getElementById('data-export-table');
  const templateButton = document.getElementById('data-download-template');
  const fileInput = document.getElementById('data-import-file');
  const importTable = document.getElementById('data-import-table');
  const preview = document.getElementById('data-import-preview');
  const applyButton = document.getElementById('data-import-apply');
  let fileText = '';
  let fileName = '';
  let plan = null;
  let validationRun = 0;
  let fileReadRun = 0;

  jsonButton?.addEventListener('click', async () => {
    setMessage('Reading all export tables…');
    setBusy(jsonButton, true, 'Preparing JSON…');
    try {
      const tables = {};
      for (const table of EXPORT_TABLES) tables[table] = await fetchExportTable(table);
      const backup = { format: 'carnix-data-export', version: 1, exportedAt: new Date().toISOString(), tables };
      download(JSON.stringify(backup, null, 2), 'application/json;charset=utf-8', `carnix-export-${todayStamp()}.json`);
      const count = Object.values(tables).reduce((total, rows) => total + rows.length, 0);
      setMessage(`JSON snapshot downloaded with ${count.toLocaleString()} rows across ${EXPORT_TABLES.length} tables.`, 'success');
      notify('CARNIX JSON export downloaded');
    } catch (error) {
      setMessage(error.message || 'Export failed.', 'error');
      notify(error.message || 'Export failed.', { type: 'error' });
    } finally { setBusy(jsonButton, false); }
  });

  csvButton?.addEventListener('click', async () => {
    const table = exportTable.value;
    setMessage(`Reading ${TABLE_LABELS[table]}…`);
    setBusy(csvButton, true, 'Preparing CSV…');
    try {
      const rows = await fetchExportTable(table);
      download(toCSV(table, rows), 'text/csv;charset=utf-8', `carnix-${table}-${todayStamp()}.csv`);
      setMessage(`${TABLE_LABELS[table]} CSV downloaded (${rows.length.toLocaleString()} rows).`, 'success');
      notify(`${TABLE_LABELS[table]} CSV downloaded`);
    } catch (error) {
      setMessage(error.message || 'Export failed.', 'error');
      notify(error.message || 'Export failed.', { type: 'error' });
    } finally { setBusy(csvButton, false); }
  });

  templateButton?.addEventListener('click', () => {
    const table = importTable.value;
    download(toCSV(table, []), 'text/csv;charset=utf-8', `carnix-${table}-template.csv`);
    setMessage(`${TABLE_LABELS[table]} CSV template downloaded.`, 'success');
  });

  async function previewFile() {
    const run = ++validationRun;
    plan = null; applyButton.disabled = true;
    preview.innerHTML = '<p>Validating file and checking matching IDs and case references…</p>';
    if (!fileText || !fileName) { preview.innerHTML = '<p>Select a CSV or JSON file to validate it. Preview does not change database records.</p>'; return; }
    try {
      const nextPlan = await buildPlan(fileName, fileText, importTable.value);
      if (run !== validationRun) return;
      plan = nextPlan;
      preview.innerHTML = renderPreview(plan);
      applyButton.disabled = plan.errors.length > 0 || !Object.values(plan.tablePlans).some(detail => detail.ready.length);
    } catch (error) {
      if (run !== validationRun) return;
      plan = null;
      preview.innerHTML = `<div class="data-import-errors">${escapeHTML(error.message || 'Could not validate this file.')}</div>`;
    }
  }

  fileInput?.addEventListener('change', async () => {
    plan = null; applyButton.disabled = true; setMessage(''); validationRun++;
    const readRun = ++fileReadRun;
    const file = fileInput.files?.[0];
    if (!file) { fileText = ''; fileName = ''; await previewFile(); return; }
    if (file.size > MAX_IMPORT_BYTES) { fileText = ''; fileName = ''; preview.innerHTML = `<div class="data-import-errors">File exceeds the ${MAX_IMPORT_BYTES / 1024 / 1024} MB limit.</div>`; return; }
    fileName = file.name;
    try {
      const text = await file.text();
      if (readRun !== fileReadRun) return;
      fileText = text;
      await previewFile();
    } catch (error) {
      if (readRun !== fileReadRun) return;
      fileText = ''; preview.innerHTML = `<div class="data-import-errors">${escapeHTML(error.message || 'Could not read file.')}</div>`;
    }
  });
  importTable?.addEventListener('change', previewFile);

  applyButton?.addEventListener('click', async () => {
    if (!plan || plan.errors.length || !document.body.classList.contains('is-admin')) return;
    const insertCount = Object.values(plan.tablePlans).reduce((sum, value) => sum + value.inserts, 0);
    const updateCount = Object.values(plan.tablePlans).reduce((sum, value) => sum + value.updates, 0);
    const message = `Apply this import?\n\n${insertCount} row(s) will be inserted and ${updateCount} matching ID(s) upserted. Case workflow/payment status and protected operational fields will not be overwritten. Audit and dispatch history is export-only. Nothing will be deleted. The database validates and commits the entire import atomically.`;
    if (!await showConfirm(message, { title: 'Apply data import?', confirmLabel: 'Apply import', danger: true })) return;

    setBusy(applyButton, true, 'Importing…');
    fileInput.disabled = true;
    importTable.disabled = true;
    const payload = Object.fromEntries(IMPORT_ORDER
      .filter(table => plan.tablePlans[table]?.ready.length)
      .map(table => [table, plan.tablePlans[table].ready.map(item => item.row)]));
    try {
      const { data, error } = await supabase.rpc('admin_import_records', { p_tables: payload });
      if (error) throw new Error(error.message || 'Import failed.');
      const counts = Object.entries(data?.tables ?? {}).map(([table, result]) =>
        `${TABLE_LABELS[table]}: ${result.inserted} inserted, ${result.updated} updated`).join('; ');
      setMessage(`Import complete — ${counts || 'no changes'}. All records committed in one transaction.`, 'success');
      notify('Data import complete');
      plan = null; fileText = ''; fileName = ''; fileInput.value = ''; applyButton.disabled = true;
      preview.innerHTML = '<p>Import complete. Select another file to continue.</p>';
    } catch (error) {
      setMessage(`${error.message || 'Import failed.'} The database rolled back the whole import; no partial batches were saved.`, 'error');
      notify('Import failed; database made no partial changes.', { type: 'error' });
    } finally {
      setBusy(applyButton, false);
      fileInput.disabled = false;
      importTable.disabled = false;
      if (plan) applyButton.disabled = plan.errors.length > 0 || !Object.values(plan.tablePlans).some(detail => detail.ready.length);
    }
  });
}
