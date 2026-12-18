export const EXPORT_TABLES = [
  'cases', 'case_stages', 'inventory', 'expenses', 'price_list',
  'production_tasks', 'qc_reviews', 'dispatches', 'dispatch_items', 'case_events', 'inventory_movements',
];

export const TABLE_FIELDS = {
  cases: ['id', 'received_date', 'doctor_name', 'patient_identifier', 'delivery_date', 'arch', 'tooth_units', 'delivered_at', 'status', 'notes', 'created_by', 'created_at', 'updated_at', 'remake_of_case_id'],
  case_stages: ['id', 'case_id', 'position', 'case_type', 'label', 'unit_price', 'quantity', 'amount', 'created_at'],
  inventory: ['id', 'name', 'category', 'unit', 'quantity', 'min_quantity', 'vendor', 'notes', 'updated_at'],
  expenses: ['id', 'date', 'category', 'vendor', 'description', 'amount', 'payment_type', 'status', 'paid_from', 'frequency', 'is_asset', 'notes', 'created_by', 'created_at'],
  price_list: ['id', 'case_type', 'label', 'price', 'active', 'created_at'],
  production_tasks: ['id', 'case_id', 'title', 'instructions', 'position', 'status', 'assigned_to', 'blocked_reason', 'started_at', 'completed_at', 'created_by', 'created_at', 'updated_at'],
  qc_reviews: ['id', 'case_id', 'outcome', 'checklist_snapshot', 'reason', 'reviewer_id', 'reviewed_at'],
  dispatches: ['id', 'dispatch_ref', 'destination', 'method', 'courier_name', 'status', 'tracking_reference', 'handover_person', 'handed_over_by', 'dispatched_at', 'delivered_at', 'delivery_note', 'created_by', 'created_at', 'updated_at'],
  dispatch_items: ['id', 'dispatch_id', 'case_id', 'outcome', 'recipient', 'proof_object_path', 'outcome_note', 'created_at', 'updated_at'],
  case_events: ['id', 'case_id', 'event_type', 'actor_id', 'happened_at', 'payload'],
  inventory_movements: ['id', 'inventory_id', 'movement_type', 'quantity_change', 'unit_cost', 'source_expense_id', 'note', 'recorded_by', 'created_at'],
};

export const IMPORT_ORDER = ['cases', 'case_stages', 'inventory', 'expenses', 'price_list', 'production_tasks'];
export const IMPORT_FIELDS = {
  cases: ['received_date', 'doctor_name', 'patient_identifier', 'delivery_date', 'arch', 'tooth_units', 'notes', 'remake_of_case_id'],
  case_stages: ['case_id', 'position', 'case_type', 'label', 'unit_price', 'quantity'],
  inventory: ['name', 'category', 'unit', 'quantity', 'min_quantity', 'vendor', 'notes'],
  expenses: ['date', 'category', 'vendor', 'description', 'amount', 'payment_type', 'status', 'paid_from', 'frequency', 'is_asset', 'notes'],
  price_list: ['case_type', 'label', 'price', 'active'],
  production_tasks: ['case_id', 'title', 'instructions', 'position'],
};
export const READ_ONLY_EXPORT_TABLES = ['qc_reviews', 'dispatches', 'dispatch_items', 'case_events', 'inventory_movements'];

const REQUIRED_FOR_NEW = {
  cases: ['received_date', 'doctor_name'],
  case_stages: ['case_id', 'case_type', 'unit_price'],
  inventory: ['name'],
  expenses: ['date', 'category', 'amount'],
  price_list: ['case_type', 'label', 'price'],
  production_tasks: ['case_id', 'title'],
};
const NULLABLE_FIELDS = new Set([
  'patient_identifier', 'delivery_date', 'arch', 'notes', 'remake_of_case_id', 'label',
  'category', 'unit', 'vendor', 'description', 'payment_type', 'status', 'paid_from',
  'frequency', 'instructions',
]);
const NUMBER_FIELDS = new Set(['position', 'unit_price', 'quantity', 'min_quantity', 'amount', 'price']);
const BOOLEAN_FIELDS = new Set(['is_asset', 'active', 'payment_status']);
const DEFAULT_ON_CSV_BLANK = new Set([
  'cases.tooth_units', 'case_stages.position', 'case_stages.quantity', 'inventory.quantity', 'inventory.min_quantity',
  'expenses.status', 'expenses.is_asset', 'price_list.active', 'production_tasks.position',
]);
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseCSV(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') {
      if (cell.length) throw new Error(`Unexpected quote near character ${i + 1}.`);
      quoted = true;
    } else if (char === ',') {
      row.push(cell); cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(value => value !== '')) rows.push(row);
      row = [];
    } else cell += char;
  }
  if (quoted) throw new Error('CSV ends inside a quoted field.');
  row.push(cell);
  if (row.some(value => value !== '')) rows.push(row);
  if (rows.length < 2) throw new Error('CSV must contain a header row and at least one data row.');
  const headers = rows[0].map(value => value.trim());
  if (headers.some(header => !header)) throw new Error('CSV headers cannot be blank.');
  if (new Set(headers).size !== headers.length) throw new Error('CSV has duplicate column names.');
  const records = rows.slice(1).map((values, index) => {
    if (values.length !== headers.length) throw new Error(`CSV row ${index + 2} has ${values.length} cells; expected ${headers.length}.`);
    return Object.fromEntries(headers.map((header, column) => [header, values[column]]));
  });
  return { headers, records };
}

function csvCell(value) {
  let text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (typeof value === 'string' && /^[\t\r ]*[=+@-]/.test(value)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function toCSV(table, records) {
  const fields = TABLE_FIELDS[table];
  if (!fields) throw new Error(`Unsupported export table: ${table}`);
  const lines = [fields.map(csvCell).join(',')];
  for (const record of records) lines.push(fields.map(field => csvCell(record[field])).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function normaliseField(table, field, rawValue) {
  if (rawValue === undefined) return { omitted: true };
  if (rawValue === null || rawValue === '') {
    if (rawValue === '' && DEFAULT_ON_CSV_BLANK.has(`${table}.${field}`)) return { omitted: true };
    if (NULLABLE_FIELDS.has(field)) return { value: null };
    return { error: `${field} cannot be blank.` };
  }
  if (field === 'id' || field === 'case_id' || field === 'remake_of_case_id') {
    const value = String(rawValue).trim();
    return UUID_PATTERN.test(value) ? { value } : { error: `${field} must be a UUID.` };
  }
  if (field === 'arch') {
    const value = String(rawValue).trim();
    return ['upper', 'lower', 'both', 'not-applicable'].includes(value)
      ? { value } : { error: 'arch must be upper, lower, both, or not-applicable.' };
  }
  if (field === 'tooth_units') {
    let units;
    if (Array.isArray(rawValue)) units = rawValue.map(value => String(value).trim());
    else {
      const source = String(rawValue).trim();
      try { units = source.startsWith('[') ? JSON.parse(source).map(value => String(value).trim()) : source.split(',').map(value => value.trim()).filter(Boolean); }
      catch { return { error: 'tooth_units must be a JSON array or comma-separated FDI tooth numbers.' }; }
    }
    const allowed = new Set(['11','12','13','14','15','16','17','18','21','22','23','24','25','26','27','28','31','32','33','34','35','36','37','38','41','42','43','44','45','46','47','48','51','52','53','54','55','61','62','63','64','65','71','72','73','74','75','81','82','83','84','85']);
    if (!Array.isArray(units) || units.some(unit => !allowed.has(unit))) return { error: 'tooth_units must contain valid FDI tooth numbers.' };
    if (new Set(units).size !== units.length) return { error: 'tooth_units cannot contain duplicate teeth.' };
    return { value: units };
  }
  if (NUMBER_FIELDS.has(field)) {
    const value = typeof rawValue === 'number' ? rawValue : Number(String(rawValue).trim());
    if (!Number.isFinite(value)) return { error: `${field} must be a valid number.` };
    if (field === 'position' && !Number.isInteger(value)) return { error: `${field} must be a whole number.` };
    if ((table === 'case_stages' && field === 'quantity' && (!Number.isInteger(value) || value < 1))) return { error: 'Case stage quantity must be a positive whole number.' };
    if (table === 'production_tasks' && field === 'position' && value < 0) return { error: 'Task position cannot be negative.' };
    if ((table === 'inventory' && field === 'min_quantity' || ['unit_price', 'min_quantity', 'amount', 'price'].includes(field)) && value < 0) return { error: `${field} cannot be negative.` };
    if (['unit_price', 'amount', 'price', 'quantity', 'min_quantity'].includes(field) && Math.abs(value) >= 100000000) return { error: `${field} exceeds the database column limit.` };
    return { value };
  }
  if (BOOLEAN_FIELDS.has(field)) {
    if (typeof rawValue === 'boolean') return { value: rawValue };
    const value = String(rawValue).trim().toLowerCase();
    if (['true', '1', 'yes'].includes(value)) return { value: true };
    if (['false', '0', 'no'].includes(value)) return { value: false };
    return { error: `${field} must be true or false.` };
  }
  if (field.endsWith('_date') || field === 'date') {
    const value = String(rawValue).trim();
    const parsed = new Date(`${value}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return { error: `${field} must use a real date in YYYY-MM-DD format.` };
    return { value };
  }
  return { value: String(rawValue) };
}

function generatedId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  throw new Error('This browser cannot generate record IDs securely. Update the browser or use a supported device.');
}

/** Client preview validator. The database RPC repeats authorization and data checks atomically. */
export function prepareImportRows(table, sourceRows, existingIds, now = new Date().toISOString()) {
  const fields = IMPORT_FIELDS[table];
  if (!fields) throw new Error(`${table} is export-only in this version.`);
  const seen = new Set();
  const ready = [];
  const errors = [];
  const ignoredFields = new Set();
  let updates = 0, inserts = 0;

  sourceRows.forEach((source, index) => {
    const rowNumber = index + 1;
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      errors.push(`Row ${rowNumber}: expected an object.`); return;
    }
    let idValue = source.id == null || source.id === '' ? generatedId() : String(source.id).trim();
    if (!UUID_PATTERN.test(idValue)) { errors.push(`Row ${rowNumber}: id must be a UUID.`); return; }
    if (seen.has(idValue)) { errors.push(`Row ${rowNumber}: duplicate id ${idValue} in this file.`); return; }
    seen.add(idValue);
    const existing = existingIds.has(idValue);
    const output = { id: idValue };
    let rowError = '';
    for (const [field, rawValue] of Object.entries(source)) {
      if (field === 'id' || rawValue === undefined) continue;
      if (!fields.includes(field)) { ignoredFields.add(field); continue; }
      const result = normaliseField(table, field, rawValue);
      if (result.error) { rowError = result.error; break; }
      if (!result.omitted) output[field] = result.value;
    }
    if (!rowError && table === 'cases') {
      const arch = output.arch ?? null;
      const units = output.tooth_units ?? [];
      const upper = new Set(['11','12','13','14','15','16','17','18','21','22','23','24','25','26','27','28','51','52','53','54','55','61','62','63','64','65']);
      const lower = new Set(['31','32','33','34','35','36','37','38','41','42','43','44','45','46','47','48','71','72','73','74','75','81','82','83','84','85']);
      if (units.length && !arch) rowError = 'Choose an arch when tooth units are provided.';
      else if (arch === 'not-applicable' && units.length) rowError = 'A not-applicable arch cannot include tooth units.';
      else if (arch === 'upper' && units.some(unit => !upper.has(unit))) rowError = 'Upper arch cases can only include upper FDI tooth numbers.';
      else if (arch === 'lower' && units.some(unit => !lower.has(unit))) rowError = 'Lower arch cases can only include lower FDI tooth numbers.';
    }
    if (rowError) { errors.push(`Row ${rowNumber} (${idValue}): ${rowError}`); return; }
    if (!existing) {
      for (const field of REQUIRED_FOR_NEW[table] ?? []) {
        if (output[field] == null || output[field] === '') { rowError = `${field} is required for a new record.`; break; }
      }
    }
    if (rowError) { errors.push(`Row ${rowNumber} (${idValue}): ${rowError}`); return; }
    const { id, ...values } = output;
    ready.push({ id, existing, row: { id, ...values } });
    if (existing) updates++; else inserts++;
  });
  return { ready, errors, ignoredFields: [...ignoredFields], updates, inserts };
}
