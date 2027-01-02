import { supabase } from '../supabase.js?v=20261212-ui';
import { barcode39Svg } from '../barcode39.js?v=20261213-trays';
import { formatMoney } from '../formatting.js';
import { showConfirm } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { notify } from '../ui-feedback.js?v=20261220-onyx-dismiss';
import { pageWindow, renderPagination } from '../list-pagination.js?v=20261212-list-1';
import { DEFAULT_DELIVERY_PREFERENCES, isDeliveryDateAvailable, minimumDeliveryDate } from '../delivery-scheduling.js?v=20261213-reception';
import { isMissingRpcError, supportsCaseArchive } from '../db-capabilities.js?v=20261227-money';

let allCases = [];
let casesPage = 1;
let activeFilter = 'all';
let searchQuery = '';
let priceList = [];
let doctors = [];
let caseTrays = [];
let activeTrayCases = [];
let showArchived = false;
let caseListTruncated = false;
let archiveReady = false;

const CASE_LIST_LIMIT = 500;

// ---------- Data ----------
async function loadData() {
  archiveReady = await supportsCaseArchive();
  let query = supabase
    .from('cases')
    .select('*, case_stages(*)')
    .order('received_date', { ascending: false })
    .order('id', { ascending: false })
    .limit(CASE_LIST_LIMIT);
  if (archiveReady) query = showArchived ? query.not('archived_at', 'is', null) : query.is('archived_at', null);
  const { data, error } = await query;
  if (error) throw error;
  allCases = data ?? [];
  caseListTruncated = allCases.length >= CASE_LIST_LIMIT;

  const [{ data: prices }, { data: doctorRows, error: doctorsError }, { data: trayRows, error: traysError }, trayAssignments] = await Promise.all([
    supabase.from('price_list').select('id, case_type, label, price').eq('active', true).order('case_type'),
    supabase.from('doctors').select('id, doctor_code, name, clinic_name').eq('active', true).order('name'),
    supabase.from('dispatch_trays').select('id,tray_code,day_of_month,active').order('tray_code'),
    loadActiveTrayCases(),
  ]);
  if (doctorsError) throw doctorsError;
  if (traysError) throw traysError;
  priceList = prices ?? [];
  doctors = doctorRows ?? [];
  caseTrays = trayRows ?? [];
  activeTrayCases = trayAssignments;
}

async function loadActiveTrayCases() {
  const rows = [];
  const activeStatuses = ['in-queue', 'received', 'in-production', 'quality-check', 'ready-for-dispatch'];
  for (let page = 0; ; page += 1) {
    let query = supabase.from('cases')
      .select('id,tray_id,delivery_date,status')
      .not('tray_id', 'is', null)
      .in('status', activeStatuses)
      .order('id', { ascending: true })
      .range(page * 1000, (page + 1) * 1000 - 1);
    if (archiveReady) query = query.is('archived_at', null);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) return rows;
  }
}

// ---------- Helpers ----------
// IST-aware today
const today = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const caseTotal = c => (c.case_stages ?? []).reduce((s, st) => s + Number(st.amount || 0), 0);

function isOverdue(c) {
  if (!c.delivery_date) return false;
  if (['delivered', 'complete'].includes(c.status)) return false;
  return new Date(c.delivery_date) < new Date(today());
}

function renderDayTraySortBar() {
  const host = document.getElementById('day-tray-sort');
  if (!host) return;
  const active = allCases.filter(c => c.delivery_date && ['in-queue','received','in-production','quality-check','ready-for-dispatch'].includes(c.status));
  const dates = [...new Set(active.map(c => c.delivery_date))].sort();
  const selectedDate = host.querySelector('#tray-sort-date')?.value || dates[0] || '';
  const selectedCases = active.filter(c => c.delivery_date === selectedDate);
  const day = selectedDate ? Number(selectedDate.slice(8,10)) : 0;
  const availableTrays = caseTrays.filter(t => t.active && Number(t.day_of_month) === day);
  const selected = new Set([...host.querySelectorAll('[data-sort-case]:checked')].map(el => el.value));
  host.innerHTML = `
    <section class="neu-card" style="padding:16px;margin:16px 0" aria-label="Sort cases into delivery day trays">
      <div class="ops-page-heading" style="margin:0 0 10px"><div><h2 style="margin:0">Sort by outgoing day</h2><p style="margin:4px 0 0">Select cases with the same expected date, then file them in a matching reusable day tray (30 cases each).</p></div></div>
      <div class="filter-row" style="margin:0 0 10px">
        <label class="field"><span>Expected delivery date</span><select id="tray-sort-date" ${dates.length ? '' : 'disabled'}>${dates.map(d => `<option value="${escapeAttr(d)}" ${d===selectedDate?'selected':''}>${escapeHtml(new Date(`${d}T12:00:00`).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}))} · day ${Number(d.slice(8,10))}</option>`).join('')}</select></label>
        <label class="field"><span>Physical tray</span><select id="tray-sort-tray" ${availableTrays.length?'':'disabled'}><option value="">${availableTrays.length?'Choose matching tray':'No active tray registered for day '+(day||'—')}</option>${availableTrays.map(t=>{const occupied=active.filter(c=>c.tray_id===t.id && c.delivery_date===selectedDate).length;return `<option value="${escapeAttr(t.id)}">${escapeHtml(t.tray_code)} · ${occupied}/30 · day ${day}</option>`}).join('')}</select></label>
      </div>
      ${selectedCases.length ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0"><button type="button" class="btn-ghost" data-tray-select-all>Select all ${selectedCases.length}</button><button type="button" class="btn-ghost" data-tray-clear>Clear</button><span class="badge badge-neutral" id="tray-selected-count">${selected.size} selected</span></div>
      <div style="max-height:240px;overflow:auto;border:1px solid var(--border,#ddd);border-radius:10px;padding:8px">${selectedCases.map(c=>`<label style="display:flex;gap:10px;align-items:center;padding:8px;border-bottom:1px solid var(--border,#eee)"><input type="checkbox" data-sort-case value="${escapeAttr(c.id)}" ${selected.has(c.id)?'checked':''}><span><b>${escapeHtml(c.patient_identifier || 'Case')}</b> · ${escapeHtml(c.doctor_name || '')}<small style="display:block">${escapeHtml(c.case_type || c.status)}${c.tray_id?' · currently in '+escapeHtml(caseTrays.find(t=>t.id===c.tray_id)?.tray_code || 'a tray'):' · bulk intake'}</small></span></label>`).join('')}</div>
      <div style="display:flex;align-items:center;gap:12px;margin-top:12px"><button type="button" class="btn-primary" data-tray-assign ${availableTrays.length?'':'disabled'}>Assign selected cases to tray</button><small>Over-capacity assignments are rejected; use another day tray.</small></div>` : '<p class="empty-row">No active cases with an expected delivery date.</p>'}
    </section>`;
}

function computeStats(list) {
  return {
    total:   list.length,
    inQueue: list.filter(c => c.status === 'in-queue').length,
    overdue: list.filter(isOverdue).length,
    notInvoiced: list.filter(c => !c.invoice_id).reduce((s, c) => s + caseTotal(c), 0),
  };
}

function filterCases() {
  let list = allCases;
  if (activeFilter === 'in-queue')  list = list.filter(c => c.status === 'in-queue');
  if (activeFilter === 'delivered') list = list.filter(c => c.status === 'delivered');
  if (activeFilter === 'overdue')   list = list.filter(isOverdue);
  if (activeFilter === 'not-invoiced') list = list.filter(c => !c.invoice_id);

  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    list = list.filter(c =>
      (c.doctor_name ?? '').toLowerCase().includes(q) ||
      (c.patient_identifier ?? '').toLowerCase().includes(q) ||
      (c.patient_name ?? '').toLowerCase().includes(q) ||
      (c.unit_code ?? '').toLowerCase().includes(q) ||
      `${c.arch ?? ''} ${(c.tooth_units ?? []).join(' ')}`.toLowerCase().includes(q) ||
      (c.case_stages ?? []).some(s => `${s.case_type ?? ''} ${s.label ?? ''}`.toLowerCase().includes(q))
    );
  }
  return list;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}
const escapeAttr = escapeHtml;

function doctorLabel(doctor) {
  const clinic = doctor.clinic_name ? ` · ${doctor.clinic_name}` : '';
  return `${doctor.doctor_code} · ${doctor.name}${clinic}`;
}
function doctorOptions(selectedId = '') {
  return doctors.map(doctor => `<option value="${escapeAttr(doctor.id)}" data-name="${escapeAttr(doctor.name)}" ${doctor.id === selectedId ? 'selected' : ''}>${escapeHtml(doctorLabel(doctor))}</option>`).join('');
}
function trayOptions(selectedId = '', includeInactiveSelection = false, deliveryDate = '', currentCaseId = '') {
  const day = deliveryDate ? Number(deliveryDate.slice(8,10)) : null;
  const available = day ? caseTrays.filter(tray => tray.active && Number(tray.day_of_month) === day) : [];
  const selectedTray = selectedId ? caseTrays.find(tray => tray.id === selectedId) : null;
  const options = [...available];
  if (selectedTray && !options.some(tray => tray.id === selectedTray.id) && (selectedTray.active || includeInactiveSelection)) {
    options.push(selectedTray);
  }
  const placeholder = !day
    ? 'Choose an estimated delivery date to see matching trays'
    : available.length
      ? `No tray assigned · ${available.length} matching tray${available.length === 1 ? '' : 's'}`
      : `No active tray marked for day ${day}`;
  const optionMarkup = options.map(tray => {
    const matchesDay = day !== null && Number(tray.day_of_month) === day;
    const used = activeTrayCases.filter(item => item.tray_id === tray.id
      && item.delivery_date === deliveryDate && item.id !== currentCaseId).length;
    const remaining = Math.max(0, 30 - used);
    const full = matchesDay && used >= 30 && tray.id !== selectedId;
    const disabled = !tray.active || !matchesDay || full;
    const detail = !tray.active ? 'inactive'
      : !matchesDay ? `day ${tray.day_of_month ?? 'unmarked'} · not for this delivery date`
        : `${used}/30 used · ${remaining} left`;
    return `<option value="${escapeAttr(tray.id)}" ${tray.id === selectedId ? 'selected' : ''} ${disabled ? 'disabled' : ''}>${escapeHtml(tray.tray_code)} · ${escapeHtml(detail)}</option>`;
  });
  return `<option value="">${escapeHtml(placeholder)}</option>${optionMarkup.join('')}`;
}

const FDI_UPPER_UNITS = ['11','12','13','14','15','16','17','18','21','22','23','24','25','26','27','28','51','52','53','54','55','61','62','63','64','65'];
const FDI_LOWER_UNITS = ['31','32','33','34','35','36','37','38','41','42','43','44','45','46','47','48','71','72','73','74','75','81','82','83','84','85'];
const FDI_ALL_UNITS = [...FDI_UPPER_UNITS, ...FDI_LOWER_UNITS];
const FDI_ARCH_OPTIONS = [
  ['', 'Select arch'],
  ['upper', 'Upper / maxillary'],
  ['lower', 'Lower / mandibular'],
  ['both', 'Both arches'],
  ['not-applicable', 'Not applicable'],
];
function archLabel(value) { return FDI_ARCH_OPTIONS.find(([key]) => key === value)?.[1] || ''; }
function renderArchUnitFields(prefix, selectedArch = '', selectedUnits = []) {
  const archOptions = FDI_ARCH_OPTIONS.map(([value, label]) => `<option value="${value}" ${value === selectedArch ? 'selected' : ''}>${label}</option>`).join('');
  const chips = selectedUnits.map(unit => `<span class="case-tooth-chip">${escapeHtml(unit)}<button type="button" data-remove-tooth="${escapeAttr(unit)}" aria-label="Remove tooth ${escapeAttr(unit)}">×</button></span>`).join('');
  return `
    <label class="field"><span>Arch <small class="case-optional-label">Optional</small></span>
      <select id="${prefix}-arch">${archOptions}</select><small>Choose upper, lower, both, or not applicable.</small></label>
    <div class="field case-tooth-field">
      <label for="${prefix}-unit-choice">Tooth units <small class="case-optional-label">FDI numbers</small></label>
      <div class="case-tooth-picker"><select id="${prefix}-unit-choice" aria-label="Choose a tooth number"><option value="">Choose a tooth</option></select><button type="button" class="btn-ghost" data-add-tooth="${prefix}">Add tooth</button></div>
      <div class="case-tooth-chips" id="${prefix}-tooth-chips" aria-live="polite">${chips || '<span class="case-tooth-empty">No tooth numbers selected</span>'}</div>
      <small id="${prefix}-tooth-help">Select multiple teeth for bridges or full-arch work. Leave blank for appliances without tooth-specific units.</small>
      <p class="case-tooth-error" id="${prefix}-tooth-error" role="status" aria-live="polite"></p>
    </div>`;
}
function wireArchUnitFields(root, prefix, initialUnits = []) {
  const archSelect = root.querySelector(`#${prefix}-arch`);
  const unitSelect = root.querySelector(`#${prefix}-unit-choice`);
  const chipContainer = root.querySelector(`#${prefix}-tooth-chips`);
  const errorEl = root.querySelector(`#${prefix}-tooth-error`);
  const selectedUnits = new Set(initialUnits.filter(unit => FDI_ALL_UNITS.includes(String(unit))).map(String));
  const groupedOptions = (label, units) => units.length
    ? `<optgroup label="${label}">${units.map(unit => `<option value="${unit}">${unit}</option>`).join('')}</optgroup>` : '';
  const renderPicker = () => {
    const arch = archSelect.value;
    const upper = arch === 'lower' || arch === 'not-applicable' ? [] : FDI_UPPER_UNITS;
    const lower = arch === 'upper' || arch === 'not-applicable' ? [] : FDI_LOWER_UNITS;
    unitSelect.innerHTML = `<option value="">Choose a tooth</option>${groupedOptions('Upper / maxillary', upper)}${groupedOptions('Lower / mandibular', lower)}`;
  };
  const validationMessage = () => {
    const arch = archSelect.value;
    const units = [...selectedUnits];
    if (units.length && !arch) return 'Choose an arch for the selected tooth numbers.';
    if (arch === 'not-applicable' && units.length) return 'Remove tooth numbers or choose an arch that applies.';
    if (arch === 'upper' && units.some(unit => !FDI_UPPER_UNITS.includes(unit))) return 'One or more selected teeth are not in the upper arch.';
    if (arch === 'lower' && units.some(unit => !FDI_LOWER_UNITS.includes(unit))) return 'One or more selected teeth are not in the lower arch.';
    return '';
  };
  const renderChips = () => {
    const units = FDI_ALL_UNITS.filter(unit => selectedUnits.has(unit));
    chipContainer.innerHTML = units.length
      ? units.map(unit => `<span class="case-tooth-chip">${unit}<button type="button" data-remove-tooth="${unit}" aria-label="Remove tooth ${unit}">×</button></span>`).join('')
      : '<span class="case-tooth-empty">No tooth numbers selected</span>';
    errorEl.textContent = validationMessage();
  };
  archSelect.addEventListener('change', () => { renderPicker(); renderChips(); });
  root.querySelector(`[data-add-tooth="${prefix}"]`).addEventListener('click', () => {
    const unit = unitSelect.value;
    if (unit) selectedUnits.add(unit);
    unitSelect.value = '';
    renderChips();
  });
  chipContainer.addEventListener('click', event => {
    const removeButton = event.target.closest('[data-remove-tooth]');
    if (!removeButton) return;
    selectedUnits.delete(removeButton.dataset.removeTooth);
    renderChips();
  });
  renderPicker();
  renderChips();
  return {
    arch: () => archSelect.value || null,
    units: () => FDI_ALL_UNITS.filter(unit => selectedUnits.has(unit)),
    validate: validationMessage,
    focus: () => archSelect.focus(),
    reset: () => { selectedUnits.clear(); archSelect.value = ''; renderPicker(); renderChips(); },
  };
}

function fmtDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtShort(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}
function fmtDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function activityStatus(value) {
  return String(value ?? 'unknown').replaceAll('-', ' ').replace(/\b\w/g, char => char.toUpperCase());
}

function statCard(label, value, tone = '') {
  return `<div class="stat-card ${tone ? 'tone-' + tone : ''}">
    <span class="stat-label">${label}</span>
    <span class="stat-value">${value}</span>
  </div>`;
}

function statusOf(c) {
  if (isOverdue(c)) return { label: 'Overdue', cls: 'danger' };
  const labels = {
    'in-queue': { label: 'In Queue', cls: 'primary' },
    received: { label: 'Received', cls: 'primary' },
    'in-production': { label: 'In Production', cls: 'primary' },
    'quality-check': { label: 'Quality Check', cls: 'warning' },
    'ready-for-dispatch': { label: 'Ready for Dispatch', cls: 'success' },
    dispatched: { label: 'Dispatched', cls: 'primary' },
    delivered: { label: 'Delivered', cls: 'success' },
    'delivery-failed': { label: 'Delivery Failed', cls: 'danger' },
    returned: { label: 'Returned', cls: 'warning' },
    complete: { label: 'Complete', cls: 'success' },
  };
  return labels[c.status] ?? { label: 'Unknown', cls: 'warning' };
}

// ================= DESKTOP TABLE ROWS =================
function renderCaseEmptyState() {
  const filtered = Boolean(searchQuery || activeFilter !== 'all');
  if (filtered) return `<div class="case-empty-state"><strong>No matching cases</strong><p>Try another search or clear the current filters.</p><button type="button" class="btn-ghost" data-clear-case-filters>Clear search &amp; filters</button></div>`;
  return `<div class="case-empty-state"><strong>No cases yet</strong><p>New cases will appear here after intake.</p></div>`;
}

function renderRows(list) {
  if (!list.length) {
    return `<tr><td colspan="6">${renderCaseEmptyState()}</td></tr>`;
  }
  return list.map(c => {
    const st = statusOf(c);
    const stages = c.case_stages ?? [];
    const primaryType = stages[0]?.case_type ?? '—';
    const stageNote = stages.length > 1 ? ` <span class="stage-count">+${stages.length - 1}</span>` : '';

    return `<tr data-id="${c.id}" class="case-row">
      <td data-label="Received">${fmtShort(c.received_date)}</td>
      <td data-label="Doctor">
        <div class="cell-main">${escapeHtml(c.doctor_name)}</div>
        ${c.patient_name ? `<div class="cell-sub">${escapeHtml(c.patient_name)}</div>` : ''}
        ${c.patient_identifier ? `<div class="cell-sub">Patient ID · ${escapeHtml(c.patient_identifier)}</div>` : ''}
        ${c.unit_code ? `<div class="cell-sub">Unit ID · ${escapeHtml(c.unit_code)}</div>` : ''}
      </td>
      <td data-label="Case">
        <div class="cell-main">${escapeHtml(primaryType)}${stageNote}</div>
        ${stages.length > 1 ? `<div class="cell-sub">${stages.length} stages</div>` : ''}
        ${c.arch || c.tooth_units?.length ? `<div class="cell-sub">${escapeHtml([archLabel(c.arch), (c.tooth_units || []).join(', ')].filter(Boolean).join(' · '))}</div>` : ''}
      </td>
      <td data-label="Delivery" class="${isOverdue(c) ? 'cell-overdue' : ''}">${fmtShort(c.delivery_date)}</td>
      <td data-label="Status">
        <span class="badge badge-${st.cls}">${st.label}</span>
        ${c.archived_at ? '<span class="badge">Archived</span>' : ''}
      </td>
      <td data-label="" class="row-actions">
        <button class="kebab-btn" data-action="menu" data-id="${c.id}" aria-label="Actions">⋯</button>
      </td>
    </tr>`;
  }).join('');
}

// ================= MOBILE LIST =================
function renderMobileRows(list) {
  if (!list.length) {
    return renderCaseEmptyState();
  }
  return list.map(c => {
    const st = statusOf(c);
    const stages = c.case_stages ?? [];
    const primaryType = stages[0]?.case_type ?? '—';
    const stageNote = stages.length > 1 ? ` <span class="stage-count">+${stages.length - 1}</span>` : '';
    const received = c.received_date ? fmtShort(c.received_date) : '—';
    const delivery = c.delivery_date ? fmtShort(c.delivery_date) : '—';
    const overdue = isOverdue(c);

    return `
      <div class="mcase-row" data-id="${c.id}">
        <div class="mcase-head">
          <b class="mcase-doctor">${escapeHtml(c.doctor_name)}</b>
          <button class="kebab-btn" data-action="menu" data-id="${c.id}" aria-label="Actions">⋯</button>
        </div>
        ${c.patient_name ? `<div class="mcase-reference">${escapeHtml(c.patient_name)}</div>` : ''}
        ${c.patient_identifier ? `<div class="mcase-reference">Patient ID · ${escapeHtml(c.patient_identifier)}</div>` : ''}
        ${c.unit_code ? `<div class="mcase-reference">Unit ID · ${escapeHtml(c.unit_code)}</div>` : ''}
        <div class="mcase-type">${escapeHtml(primaryType)}${stageNote}</div>
        ${c.arch || c.tooth_units?.length ? `<div class="mcase-reference">${escapeHtml([archLabel(c.arch), (c.tooth_units || []).join(', ')].filter(Boolean).join(' · '))}</div>` : ''}
        <div class="mcase-dates">
          <span>${received}</span>
          <span class="mcase-arrow">→</span>
          <span class="${overdue ? 'cell-overdue' : ''}">${delivery}</span>
        </div>
        <div class="mcase-badges">
          <span class="badge badge-${st.cls}">${st.label}</span>
          ${c.archived_at ? '<span class="badge">Archived</span>' : ''}
        </div>
      </div>
    `;
  }).join('');
}
// ================= LIST VIEW =================
export async function renderCases() {
  await loadData();
  const s = computeStats(allCases);
  const filtered = filterCases();
  const page = pageWindow(filtered, casesPage);
  casesPage = page.page;

  return `
    <div class="ops-page-heading">
      <div><span class="page-kicker">WORKSPACE / CASE MANAGEMENT</span><h1>Cases</h1><p>Track incoming work, stage progress and promised delivery.</p></div>
      ${['admin', 'management', 'reception'].includes(document.body.dataset.role) ? '<a class="btn-primary" href="#/cases/new">New case</a>' : ''}
    </div>

    <div class="stats-row">
      ${statCard('Total', s.total)}
      ${statCard('In Queue', s.inQueue, 'primary')}
      ${statCard('Overdue', s.overdue, 'danger')}
      ${statCard(showArchived ? 'Archived' : 'Not invoiced', showArchived ? s.total : formatMoney(s.notInvoiced), 'warning')}
    </div>

    <div id="day-tray-sort"></div>

    <div class="filter-row">
      <div class="chips">
        <button type="button" class="chip ${activeFilter === 'all' ? 'active' : ''}" data-filter="all" aria-pressed="${activeFilter === 'all'}">All</button>
        <button type="button" class="chip ${activeFilter === 'in-queue' ? 'active' : ''}" data-filter="in-queue" aria-pressed="${activeFilter === 'in-queue'}">In Queue</button>
        <button type="button" class="chip ${activeFilter === 'overdue' ? 'active' : ''}" data-filter="overdue" aria-pressed="${activeFilter === 'overdue'}">Overdue</button>
        <button type="button" class="chip ${activeFilter === 'delivered' ? 'active' : ''}" data-filter="delivered" aria-pressed="${activeFilter === 'delivered'}">Delivered</button>
        <button type="button" class="chip ${activeFilter === 'not-invoiced' ? 'active' : ''}" data-filter="not-invoiced" aria-pressed="${activeFilter === 'not-invoiced'}">Not invoiced</button>
        ${archiveReady ? `<button type="button" class="chip ${showArchived ? 'active' : ''}" data-filter="archived" aria-pressed="${showArchived}">Archived</button>` : ''}
      </div>
      <input type="search" id="case-search" class="search-input" aria-label="Search cases by doctor, case type, or patient reference"
             placeholder="Search doctor, case, patient…" value="${escapeAttr(searchQuery)}" />
    </div>

    ${caseListTruncated && !showArchived ? `<p class="case-list-note" role="status">Showing the ${CASE_LIST_LIMIT} most recent cases. Older cases are not loaded on this screen.</p>` : ''}

    <!-- Desktop table -->
    <div class="table-wrap neu-card desktop-only">
      <table class="data-table" id="cases-table">
        <thead>
          <tr>
            <th>Received</th>
            <th>Doctor</th>
            <th>Case</th>
            <th>Delivery</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody id="cases-rows">${renderRows(page.items)}</tbody>
      </table>
    </div>

    <!-- Mobile list -->
    <div class="mobile-cases mobile-only" id="cases-mobile">
      ${renderMobileRows(page.items)}
    </div>
    <div id="cases-pagination">${renderPagination(page, 'cases')}</div>

    <div id="modal-root"></div>
  `;
}

export function wireCases() {
  renderDayTraySortBar();
  // Filters
  document.querySelectorAll('.chip[data-filter]').forEach(chip => {
    chip.addEventListener('click', async () => {
      const next = chip.dataset.filter;
      const wantArchived = next === 'archived';
      activeFilter = wantArchived ? 'all' : next;
      const needsReload = wantArchived !== showArchived;
      showArchived = wantArchived;
      casesPage = 1;
      document.querySelectorAll('.chip[data-filter]').forEach(c => {
        const selected = c === chip;
        c.classList.toggle('active', selected);
        c.setAttribute('aria-pressed', String(selected));
      });
      if (needsReload) await refresh();
      else paintRows();
    });
  });

  // Search
  const search = document.getElementById('case-search');
  let searchTimer;
  search?.addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchQuery = e.target.value.trim();
      casesPage = 1;
      paintRows();
    }, 180);
  });

    // Row / kebab clicks — scoped to #app so it's GC'd when the page is replaced
  const appRoot = document.getElementById('app');
  appRoot.addEventListener('change', (e) => {
    if (e.target.id === 'tray-sort-date') { renderDayTraySortBar(); return; }
    if (e.target.matches('[data-sort-case]')) {
      const count = document.getElementById('tray-selected-count');
      if (count) count.textContent = `${document.querySelectorAll('[data-sort-case]:checked').length} selected`;
    }
  });
  appRoot.addEventListener('click', async (e) => {
    if (e.target.closest('[data-tray-select-all]')) { document.querySelectorAll('[data-sort-case]').forEach(el => { el.checked = true; }); const n=document.getElementById('tray-selected-count'); if(n)n.textContent=`${document.querySelectorAll('[data-sort-case]:checked').length} selected`; return; }
    if (e.target.closest('[data-tray-clear]')) { document.querySelectorAll('[data-sort-case]').forEach(el => { el.checked = false; }); const n=document.getElementById('tray-selected-count'); if(n)n.textContent='0 selected'; return; }
    if (e.target.closest('[data-tray-assign]')) {
      const ids=[...document.querySelectorAll('[data-sort-case]:checked')].map(el=>el.value);
      const trayId=document.getElementById('tray-sort-tray')?.value;
      if (!ids.length || !trayId) { notify('Select cases and a matching day tray', {type:'error'}); return; }
      if (ids.length>30) { notify('Select up to 30 cases per tray. Use another tray for overflow.', {type:'error'}); return; }
      const button=e.target.closest('[data-tray-assign]'); button.disabled=true; button.textContent='Assigning…';
      const {data,error}=await supabase.rpc('assign_cases_to_day_tray',{p_case_ids:ids,p_tray_id:trayId});
      if(error) { notify(error.message,{type:'error'}); button.disabled=false; button.textContent='Assign selected cases to tray'; return; }
      notify(`${data.assigned} cases assigned to ${data.tray_code}`); await refresh(); return;
    }
    const clearFilters = e.target.closest('[data-clear-case-filters]');
    if (clearFilters) {
      clearTimeout(searchTimer);
      activeFilter = 'all';
      searchQuery = '';
      casesPage = 1;
      if (search) search.value = '';
      document.querySelectorAll('.chip[data-filter]').forEach(chip => {
        const selected = chip.dataset.filter === 'all';
        chip.classList.toggle('active', selected);
        chip.setAttribute('aria-pressed', String(selected));
      });
      paintRows();
      search?.focus();
      return;
    }
    const pageButton = e.target.closest('button[data-list-page="cases"]');
    if (pageButton) { casesPage = Number(pageButton.dataset.page); paintRows(); document.querySelector('#cases-pagination [aria-current="page"]')?.focus(); return; }
    const kebab = e.target.closest('button[data-action="menu"]');
    if (kebab) { e.stopPropagation(); openActions(kebab.dataset.id, kebab); return; }
    const row = e.target.closest('tr[data-id]');
    if (row) { openCaseDetail(row.dataset.id); return; }
    const mrow = e.target.closest('.mcase-row[data-id]');
    if (mrow) { openCaseDetail(mrow.dataset.id); return; }
  });
}

  
function paintRows() {
  const filtered = filterCases();
  const page = pageWindow(filtered, casesPage);
  casesPage = page.page;
  const desktop = document.getElementById('cases-rows');
  const mobile  = document.getElementById('cases-mobile');
  const pagination = document.getElementById('cases-pagination');
  if (desktop) desktop.innerHTML = renderRows(page.items);
  if (mobile) mobile.innerHTML = renderMobileRows(page.items);
  if (pagination) pagination.innerHTML = renderPagination(page, 'cases');
}

// ================= ACTION SHEET =================
function openActions(id, anchorEl) {
  if (!document.body.classList.contains('can-manage-operations')) return;
  const c = allCases.find(x => x.id === id);
  if (!c) return;

  // Remove any existing menu
  document.getElementById('kebab-menu-root')?.remove();

  const isDelivered = c.status === 'delivered';
  const archived = Boolean(c.archived_at);

  const menu = document.createElement('div');
  menu.id = 'kebab-menu-root';
  menu.className = 'kebab-menu-root';
  menu.innerHTML = `
    <div class="kebab-backdrop"></div>
    <div class="kebab-sheet">
      ${archived ? '' : `<button class="kebab-action" data-action="edit">
        <span>Edit case</span>
      </button>
      <button class="kebab-action" data-action="deliver">
        <span>${isDelivered ? 'Reopen case' : 'Manage production & delivery'}</span>
      </button>`}
      <button class="kebab-action ${archived ? '' : 'danger'}" data-action="archive">
        <span>${archived ? 'Restore case' : 'Archive case'}</span>
      </button>
    </div>
  `;

  document.body.appendChild(menu);

  const close = () => menu.remove();

  menu.querySelector('.kebab-backdrop').addEventListener('click', close);

  menu.querySelector('[data-action="edit"]')?.addEventListener('click', () => {
    close();
    openEdit(c.id);
  });

  menu.querySelector('[data-action="deliver"]')?.addEventListener('click', async () => {
    close();
    if (!isDelivered) {
      window.location.hash = '#/production';
      return;
    }
    const { error } = await supabase
      .from('cases').update({ status: 'in-queue', delivered_at: null }).eq('id', c.id);
    if (error) { notify(error.message, { type: 'error' }); return; }
    notify('Case reopened');
    await refresh();
  });

  menu.querySelector('[data-action="archive"]').onclick = () => {
    close();
    toggleArchive(c);
  };
}

// ================= ARCHIVE / RESTORE =================
// A case with any recorded history can never be deleted (the database keeps
// production, QC, dispatch and delivery rows pointing at it), so cases are
// archived instead: they leave the working lists and invoicing, history stays.
async function toggleArchive(c) {
  const restoring = Boolean(c.archived_at);
  const confirmed = await showConfirm(
    restoring
      ? `Restore ${c.doctor_name}'s case from ${fmtShort(c.received_date)} back into the working lists?`
      : `Archive ${c.doctor_name}'s case from ${fmtShort(c.received_date)}? It leaves the working lists and invoicing, but every record is kept and it can be restored later.`,
    {
      title: restoring ? 'Restore this case?' : 'Archive this case?',
      confirmLabel: restoring ? 'Restore case' : 'Archive case',
      danger: !restoring,
    },
  );
  if (!confirmed) return;

  const { error } = restoring
    ? await supabase.rpc('restore_case', { p_case_id: c.id })
    : await supabase.rpc('archive_case', { p_case_id: c.id, p_reason: null });

  if (error) {
    notify(isMissingRpcError(error)
      ? 'Archiving needs the latest database update (sql/20261227090000_case_write_rpcs_and_archive.sql). Nothing was changed.'
      : error.message, { type: 'error' });
    return;
  }
  notify(restoring ? 'Case restored' : 'Case archived');
  await refresh();
}

// ================= CASE ACTIVITY =================
function describeCaseEvent(event) {
  const payload = event.payload && typeof event.payload === 'object' ? event.payload : {};
  const statusChange = (from, to) => `${activityStatus(from)} → ${activityStatus(to)}`;
  switch (event.event_type) {
    case 'case.created':
      return { title: 'Case record created', detail: payload.status ? `Initial status: ${activityStatus(payload.status)}` : '' };
    case 'case.status_changed':
      return { title: 'Case status changed', detail: statusChange(payload.from, payload.to) };
    case 'case.remake_link_changed':
      return { title: 'Remake relationship updated', detail: `${payload.from_case_id ? 'Previous link existed' : 'No previous link'} · ${payload.to_case_id ? 'Link now recorded' : 'Link removed'}` };
    case 'production.task_created':
      return { title: 'Production task added', detail: payload.title || '' };
    case 'production.task_updated': {
      const changes = [];
      if (payload.from_status !== payload.to_status) changes.push(statusChange(payload.from_status, payload.to_status));
      if (payload.from_assigned_to !== payload.to_assigned_to) changes.push('Assignment updated');
      if (payload.blocked_reason) changes.push(`Blocked: ${payload.blocked_reason}`);
      return { title: 'Production task updated', detail: [payload.title, ...changes].filter(Boolean).join(' · ') };
    }
    case 'production.task_deleted':
      return { title: 'Production task removed', detail: payload.title || '' };
    case 'qc.review_submitted':
      return { title: 'QC review recorded', detail: [payload.outcome ? `Outcome: ${activityStatus(payload.outcome)}` : '', payload.reason].filter(Boolean).join(' · ') };
    case 'dispatch.case_added':
      return { title: 'Case added to a dispatch', detail: '' };
    case 'dispatch.case_outcome_changed':
      return { title: 'Dispatch outcome updated', detail: statusChange(payload.from, payload.to) };
    case 'dispatch.item_deleted':
      return { title: 'Case removed from a dispatch', detail: '' };
    case 'dispatch.status_changed':
      return { title: `Dispatch ${payload.dispatch_ref || 'status'} updated`, detail: statusChange(payload.from, payload.to) };
    default:
      return { title: activityStatus(event.event_type?.replaceAll('.', ' ')), detail: '' };
  }
}

function renderCaseActivity(events) {
  if (!events.length) {
    return '<p class="case-activity-empty">No operational events are recorded for this case. This does not mean no earlier work occurred; historical activity was not backfilled.</p>';
  }
  return `<ol class="case-activity-list">${events.map(event => {
    const summary = describeCaseEvent(event);
    return `<li class="case-activity-item"><span class="case-activity-marker" aria-hidden="true"></span><div class="case-activity-copy"><div class="case-activity-top"><strong>${escapeHtml(summary.title)}</strong><time datetime="${escapeAttr(event.happened_at || '')}">${escapeHtml(fmtDateTime(event.happened_at))}</time></div>${summary.detail ? `<p>${escapeHtml(summary.detail)}</p>` : ''}</div></li>`;
  }).join('')}</ol>`;
}

async function loadCaseActivity(caseId) {
  const content = document.getElementById('case-activity-content');
  if (!content || content.dataset.caseId !== caseId) return;
  content.innerHTML = '<p class="case-activity-state" role="status">Loading recorded activity…</p>';
  let data;
  let error;
  try {
    ({ data, error } = await supabase.from('case_events')
      .select('id,event_type,happened_at,payload')
      .eq('case_id', caseId)
      .order('happened_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(50));
  } catch (loadError) {
    error = loadError;
  }
  if (!content.isConnected || content.dataset.caseId !== caseId) return;
  if (error) {
    content.innerHTML = `<p class="case-activity-state" role="alert">Could not load recorded activity: ${escapeHtml(error.message || 'Please try again.')} <button type="button" class="case-activity-retry">Retry</button></p>`;
    content.querySelector('.case-activity-retry')?.addEventListener('click', () => loadCaseActivity(caseId), { once: true });
    return;
  }
  const events = data ?? [];
  content.innerHTML = `<p class="sr-only" role="status">Loaded ${events.length} recorded events. Most recent first.</p>${renderCaseActivity(events)}`;
}

// ================= DETAIL MODAL =================
function renderDetail(c) {
  const st = statusOf(c);
  const total = caseTotal(c);
  const stages = c.case_stages ?? [];
  const isReadOnly = !document.body.classList.contains('can-manage-operations');

  return `
    <div class="case-modal-backdrop" id="case-detail">
      <div class="case-modal" role="dialog" aria-modal="true" aria-label="Case dialog">
        <div class="case-modal-header">
          <div>
            <div class="case-modal-eyebrow">Case · ${fmtDate(c.received_date)}</div>
            <h3>${escapeHtml(c.doctor_name)}</h3>
            ${c.patient_name ? `<div class="case-modal-sub">Patient · ${escapeHtml(c.patient_name)}</div>` : ''}
            ${c.patient_identifier ? `<div class="case-modal-sub">Patient ID · ${escapeHtml(c.patient_identifier)}</div>` : ''}
            ${c.unit_code ? `<div class="case-modal-sub">Unit ID · ${escapeHtml(c.unit_code)}</div>` : ''}
            ${c.remake_type ? `<div class="case-modal-sub">${escapeHtml(c.remake_type)} of case ${escapeHtml(c.remake_of_case_id ? String(c.remake_of_case_id).slice(0, 8) : '—')} · ${escapeHtml(c.remake_reason || 'Reason not recorded')}</div>` : ''}
          </div>
          <button type="button" class="modal-close case-detail-close" id="detail-close" aria-label="Close case details" title="Close case details"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#close"/></svg></button>
        </div>

        ${/^[0-9]{10}$/.test(c.patient_identifier || '') && c.unit_code ? `<div class="case-label-action"><button type="button" class="btn-ghost" id="print-patient-label">Print patient barcode label</button><small>Barcode identifies the patient; Unit ID identifies this case.</small></div>` : ''}

        <div class="case-modal-badges">
          <span class="badge badge-${st.cls}">${st.label}</span>
          ${c.archived_at
            ? '<span class="badge">Archived</span>'
            : c.invoice_id
              ? '<span class="badge badge-success">Invoiced</span>'
              : '<span class="badge badge-warning">Not invoiced</span>'}
        </div>

        <div class="detail-grid">
          <div class="detail-item"><span>Received</span><b>${fmtDate(c.received_date)}</b></div>
          <div class="detail-item"><span>Delivery</span><b class="${isOverdue(c) ? 'cell-overdue' : ''}">${fmtDate(c.delivery_date)}</b></div>
          <div class="detail-item"><span>Delivered at</span><b>${fmtDate(c.delivered_at)}</b></div>
          <div class="detail-item"><span>Arch</span><b>${escapeHtml(archLabel(c.arch) || '—')}</b></div>
          <div class="detail-item"><span>Tooth units · FDI</span><b>${escapeHtml((c.tooth_units || []).join(', ') || '—')}</b></div>
        </div>

        <div class="detail-section">
          <div class="detail-section-head"><h4>Stages</h4></div>
          <div class="stage-list">
            ${stages.map((s, i) => `
              <div class="stage-line">
                <div class="stage-line-main">
                  <span class="stage-line-num">${i + 1}</span>
                  <div>
                    <b>${escapeHtml(s.case_type)}</b>
                    <div class="cell-sub">${escapeHtml(s.label || '')} · ${formatMoney(s.unit_price)} × ${s.quantity}</div>
                  </div>
                </div>
                <b>${formatMoney(s.amount)}</b>
              </div>
            `).join('')}
            <div class="stage-total"><span>Total</span><b>${formatMoney(total)}</b></div>
          </div>
        </div>

        <div class="detail-section case-activity-section">
          <div class="detail-section-head"><h4>Recorded activity</h4></div>
          <p class="case-activity-disclosure">Showing up to 50 of the most recent operational events recorded by the app. Historical activity was not backfilled; actor names are not shown here.</p>
          <div id="case-activity-content" data-case-id="${escapeAttr(c.id)}"><p class="case-activity-state" role="status">Loading recorded activity…</p></div>
        </div>

        <div class="detail-section">
          <div class="detail-section-head"><h4>Notes</h4></div>
          ${isReadOnly
            ? `<p>${escapeHtml(c.notes || 'No notes recorded.')}</p>`
            : `<textarea id="detail-notes" rows="3" placeholder="Add notes about this case…">${escapeHtml(c.notes ?? '')}</textarea>
               <div class="notes-actions"><button class="btn-ghost" id="save-notes">Save notes</button></div>`}
        </div>

        <div class="case-modal-actions">
          ${c.status !== 'delivered'
            ? `<button class="btn-primary" id="detail-production">Open Production</button>`
            : !isReadOnly ? `<button class="btn-ghost" id="detail-reopen">Reopen</button>` : ''}
          ${isReadOnly ? '' : c.archived_at
            ? `<button class="btn-ghost" id="detail-archive">Restore</button>`
            : `<button class="btn-ghost" id="detail-edit">Edit</button>
          <button class="btn-ghost danger" id="detail-archive">Archive</button>`}
        </div>
        <p class="auth-msg" id="detail-msg"></p>
      </div>
    </div>
  `;
}

function printPatientLabel(c) {
  if (!c.patient_identifier || !c.unit_code) {
    notify('Patient ID or Unit ID is missing. Refresh the case after the identity migration is applied.', { type: 'error' });
    return;
  }
  const popup = window.open('', '_blank', 'width=520,height=420');
  if (!popup) { notify('Allow pop-ups to print the patient label.', { type: 'error' }); return; }
  const barcode = barcode39Svg(c.patient_identifier);
  popup.document.write(`<html><head><title>${escapeHtml(c.unit_code)} patient label</title><style>
    @page{margin:4mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;margin:0;padding:5mm;color:#111}
    .label{width:90mm;min-height:48mm;border:1px solid #222;padding:4mm;display:grid;grid-template-columns:1fr;gap:2mm}
    h1{font-size:15px;margin:0}p{margin:0;font-size:10px}.barcode{height:17mm}.barcode svg{width:100%;height:100%}
    .ids{display:flex;justify-content:space-between;gap:4mm;font-weight:bold;font-size:10px}
    @media print{body{padding:0}.label{border:0;width:100%;min-height:0}}
  </style></head><body><article class="label"><h1>${escapeHtml(c.patient_name || 'Patient')}</h1><div class="ids"><span>Patient ID ${escapeHtml(c.patient_identifier)}</span><span>Unit ${escapeHtml(c.unit_code)}</span></div><div class="barcode">${barcode}</div><p>Doctor: ${escapeHtml(c.doctor_name || '—')}</p><p>Received: ${escapeHtml(fmtDate(c.received_date))}</p></article><script>window.onload=()=>window.print()</script></body></html>`);
  popup.document.close();
}

function openCaseDetail(id) {
  const c = allCases.find(x => x.id === id);
  if (!c) return;
  const root = document.getElementById('modal-root');
  root.innerHTML = renderDetail(c);
  wireDetail(c);
  loadCaseActivity(c.id);
}

function wireDetail(c) {
  const root = document.getElementById('modal-root');
  root.querySelector('#detail-close').onclick = () => { root.innerHTML = ''; };
  root.querySelector('#print-patient-label')?.addEventListener('click', () => printPatientLabel(c));
  root.querySelector('.case-modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'case-detail') root.innerHTML = '';
  });

  root.querySelector('#save-notes')?.addEventListener('click', async () => {
    const notes = root.querySelector('#detail-notes').value.trim() || null;
    const { error } = await supabase.from('cases').update({ notes }).eq('id', c.id);
    const msg = root.querySelector('#detail-msg');
    if (error) { msg.textContent = error.message; msg.className = 'auth-msg error'; notify(error.message, { type: 'error' }); return; }
    msg.textContent = 'Notes saved'; msg.className = 'auth-msg ok';
    notify('Case notes saved');
    setTimeout(() => { msg.textContent = ''; msg.className = 'auth-msg'; }, 1500);
  });

  root.querySelector('#detail-production')?.addEventListener('click', () => {
    root.innerHTML = '';
    window.location.hash = '#/production';
  });

  root.querySelector('#detail-reopen')?.addEventListener('click', async () => {
    const { error } = await supabase.from('cases')
      .update({ status: 'in-queue', delivered_at: null }).eq('id', c.id);
    if (error) { notify(error.message, { type: 'error' }); return; }
    root.innerHTML = '';
    notify('Case reopened');
    await refresh();
  });

  root.querySelector('#detail-edit')?.addEventListener('click', () => openEdit(c.id));
  root.querySelector('#detail-archive')?.addEventListener('click', () => { root.innerHTML = ''; toggleArchive(c); });
}

// ================= EDIT MODAL =================
function renderEditForm(c) {
  const stageRows = (c.case_stages ?? []).map(s => {
    const savedPrice = Number(s.unit_price ?? 0);
    const opts = [`
      <option value="saved-${escapeAttr(s.id)}"
        data-label="${escapeAttr(s.label ?? '')}"
        data-price="${savedPrice}"
        data-type="${escapeAttr(s.case_type)}"
        selected>
        Keep saved · ${escapeHtml(s.case_type)} · ${formatMoney(savedPrice)}
      </option>`, ...priceList.map(p => `
      <option value="${p.id}"
        data-label="${escapeAttr(p.label)}"
        data-price="${p.price}"
        data-type="${escapeAttr(p.case_type)}">
        Use current price · ${escapeHtml(p.case_type)}
      </option>`)].join('');
    return `
      <div class="stage-row">
        <div class="stage-fields">
          <label class="field field-wide-2">
            <span>Case Type</span>
            <select class="stage-type" required>
              <option value="">— Select —</option>
              ${opts}
            </select>
          </label>
          <label class="field">
            <span>Qty</span>
            <input type="number" class="stage-qty" min="1" value="${s.quantity}" required />
          </label>
          <label class="field">
            <span>Price</span>
            <input type="text" class="stage-price" readonly value="${formatMoney(s.amount)}" />
          </label>
          <button type="button" class="stage-remove" title="Remove">×</button>
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="case-modal-backdrop" id="case-detail">
      <div class="case-modal" role="dialog" aria-modal="true" aria-label="Case dialog">
        <div class="case-modal-header">
          <div>
            <div class="case-modal-eyebrow">Edit case</div>
            <h3>${escapeHtml(c.doctor_name)}</h3>
          </div>
          <button type="button" class="modal-close" id="edit-close" aria-label="Close case editor"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#close"/></svg></button>
        </div>

        <form id="edit-form">
          <div class="form-section">
            <div class="form-grid">
              <label class="field"><span>Received</span>
                <input type="date" id="e-received" value="${c.received_date ?? ''}" required /></label>
              <label class="field"><span>Delivery</span>
                <input type="date" id="e-delivery" value="${c.delivery_date ?? ''}" /></label>
              <label class="field"><span>Doctor</span>
                <select id="e-doctor" required><option value="">Select a doctor</option>${doctorOptions(c.doctor_id ?? '')}</select></label>
              <label class="field"><span>System Patient ID</span>
                <input type="text" id="e-patient" value="${escapeAttr(c.patient_identifier ?? '')}" readonly aria-readonly="true" /><small>Patient IDs are generated and cannot be changed on an existing case.</small></label>
              <label class="field"><span>Assigned tray</span>
                <select id="e-tray">${trayOptions(c.tray_id ?? '', true, c.delivery_date ?? '', c.id)}</select><small>Optional. Choose an active tray marked for this delivery day; capacity and remaining positions are shown.</small></label>
              ${renderArchUnitFields('e', c.arch ?? '', c.tooth_units ?? [])}
            </div>
          </div>

          <div class="form-section">
            <div class="section-head">
              <h4>Stages</h4>
              ${c.invoice_id ? '' : '<button type="button" class="btn-ghost" id="edit-add-stage">+ Add stage</button>'}
            </div>
            ${c.invoice_id
              ? '<p class="case-edit-price-note">This case is already on an invoice, so its stages are locked. Void or correct the invoice to change what was billed.</p>'
              : '<p class="case-edit-price-note">Saved stage prices stay unchanged unless you choose a current catalog price.</p>'}
            <div id="edit-stages">${stageRows}</div>
            <div class="case-total-row"><span>Case total</span><b id="edit-total">${formatMoney(0)}</b></div>
          </div>

          <div class="case-modal-actions">
            <button type="button" class="btn-ghost" id="edit-cancel">Cancel</button>
            <button type="submit" class="btn-primary" id="edit-save">Save changes</button>
          </div>
          <p class="auth-msg" id="edit-msg"></p>
        </form>
      </div>
    </div>
  `;
}

function openEdit(id) {
  const c = allCases.find(x => x.id === id);
  if (!c) return;
  const root = document.getElementById('modal-root');
  root.innerHTML = renderEditForm(c);
  wireEdit(c);
}

function wireEdit(c) {
  const root = document.getElementById('modal-root');
  const stagesList = root.querySelector('#edit-stages');
  const totalEl = root.querySelector('#edit-total');
  const archUnits = wireArchUnitFields(root, 'e', c.tooth_units ?? []);
  const editDelivery = root.querySelector('#e-delivery');
  const editTray = root.querySelector('#e-tray');
  editDelivery?.addEventListener('change', () => {
    const keep = caseTrays.find(tray => tray.id === editTray?.value && Number(tray.day_of_month) === Number(editDelivery.value.slice(8,10)))?.id || '';
    if (editTray) editTray.innerHTML = trayOptions(keep, true, editDelivery.value, c.id);
  });

  function recalcTotals() {
    let total = 0;
    stagesList.querySelectorAll('.stage-row').forEach(row => {
      const qty = Number(row.querySelector('.stage-qty').value) || 0;
      const opt = row.querySelector('.stage-type').selectedOptions[0];
      const price = opt && opt.value ? Number(opt.dataset.price) || 0 : 0;
      total += qty * price;
      row.querySelector('.stage-price').value = formatMoney(qty * price);
    });
    totalEl.textContent = formatMoney(total);
  }

  function addStageRow() {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="stage-row">
        <div class="stage-fields">
          <label class="field field-wide-2">
            <span>Case Type</span>
            <select class="stage-type" required>
              <option value="">— Select —</option>
              ${priceList.map(p => `
                <option value="${p.id}" data-label="${escapeAttr(p.label)}"
                  data-price="${p.price}" data-type="${escapeAttr(p.case_type)}">
                  ${escapeHtml(p.case_type)}
                </option>`).join('')}
            </select>
          </label>
          <label class="field"><span>Qty</span>
            <input type="number" class="stage-qty" min="1" value="1" required /></label>
          <label class="field"><span>Price</span>
            <input type="text" class="stage-price" readonly value="${formatMoney(0)}" /></label>
          <button type="button" class="stage-remove" title="Remove">×</button>
        </div>
      </div>`;
    stagesList.appendChild(wrap.firstElementChild);
    recalcTotals();
  }

  stagesList.addEventListener('change', recalcTotals);
  stagesList.addEventListener('input',  recalcTotals);
  stagesList.addEventListener('click', (e) => {
    if (e.target.classList.contains('stage-remove')) {
      e.target.closest('.stage-row').remove();
      recalcTotals();
    }
  });

  root.querySelector('#edit-add-stage').onclick = addStageRow;
  root.querySelector('#edit-close').onclick  = () => { root.innerHTML = ''; };
  root.querySelector('#edit-cancel').onclick = () => openCaseDetail(c.id);

  recalcTotals();

  root.querySelector('#edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = root.querySelector('#edit-msg');
    msg.textContent = ''; msg.className = 'auth-msg';

    const newStages = [...stagesList.querySelectorAll('.stage-row')].map((row, i) => {
      const opt = row.querySelector('.stage-type').selectedOptions[0];
      return {
        position:   i,
        case_type:  opt?.dataset.type ?? '',
        label:      opt?.dataset.label || null,
        unit_price: Number(opt?.dataset.price ?? 0),
        quantity:   Number(row.querySelector('.stage-qty').value) || 1,
      };
    }).filter(s => s.case_type);

    if (!newStages.length) {
      msg.textContent = 'Add at least one stage.'; msg.className = 'auth-msg error'; return;
    }
    const archUnitError = archUnits.validate();
    if (archUnitError) {
      msg.textContent = archUnitError; msg.className = 'auth-msg error';
      archUnits.focus();
      return;
    }

    const saveBtn = root.querySelector('#edit-save');
    saveBtn.disabled = true; saveBtn.textContent = 'Saving…';

    const header = {
      received_date:      root.querySelector('#e-received').value,
      delivery_date:      root.querySelector('#e-delivery').value || null,
      doctor_id:          root.querySelector('#e-doctor').value || null,
      doctor_name:        root.querySelector('#e-doctor').selectedOptions[0]?.dataset.name ?? '',
      patient_identifier: root.querySelector('#e-patient').value.trim() || null,
      tray_id:            root.querySelector('#e-tray').value || null,
      arch:               archUnits.arch(),
      tooth_units:        archUnits.units(),
    };
    // Stages of an invoiced case are frozen by the database as well.
    const stagePayload = c.invoice_id ? null : newStages;

    const restoreButton = () => { saveBtn.disabled = false; saveBtn.textContent = 'Save changes'; };
    const { error: saveError } = await supabase.rpc('update_case_with_stages', {
      p_case_id: c.id,
      p_case: header,
      p_stages: stagePayload,
    });

    if (saveError) {
      if (!isMissingRpcError(saveError)) {
        msg.textContent = saveError.message; msg.className = 'auth-msg error';
        notify(saveError.message, { type: 'error' });
        restoreButton(); return;
      }
      // Database without the new function: save the case details only, and never
      // delete saved stages before the replacements are known to be stored.
      const { error: headerError } = await supabase.from('cases').update(header).eq('id', c.id);
      if (headerError) {
        msg.textContent = headerError.message; msg.className = 'auth-msg error';
        notify(headerError.message, { type: 'error' });
        restoreButton(); return;
      }
      root.innerHTML = '';
      notify('Case details saved. Stage changes need the latest database update.');
      await refresh();
      return;
    }

    root.innerHTML = '';
    notify('Case updated');
    await refresh();
  });
}

// ================= REFRESH =================
async function refresh() {
  await loadData();
  renderDayTraySortBar();
  const s = computeStats(allCases);
  const statsRow = document.querySelector('.stats-row');
  if (statsRow) {
    statsRow.innerHTML = [
      statCard('Total', s.total),
      statCard('In Queue', s.inQueue, 'primary'),
      statCard('Overdue', s.overdue, 'danger'),
      statCard('Unpaid', formatMoney(s.unpaid), 'warning'),
    ].join('');
  }
  paintRows();
}

// ================= NEW CASE (full page) =================
function stageRowHtml() {
  return `
    <div class="stage-row">
      <div class="stage-fields">
        <label class="field field-wide-2">
          <span>Case Type</span>
          <select class="stage-type" required>
            <option value="">— Select a case type —</option>
            ${priceList.map(p => `
              <option value="${p.id}" data-label="${escapeAttr(p.label)}"
                data-price="${p.price}" data-type="${escapeAttr(p.case_type)}">
                ${escapeHtml(p.case_type)}
              </option>`).join('')}
          </select>
        </label>
        <label class="field"><span>Qty</span>
          <input type="number" class="stage-qty" min="1" value="1" required /></label>
        <label class="field"><span>Price</span>
          <input type="text" class="stage-price" readonly value="${formatMoney(0)}" /></label>
        <button type="button" class="stage-remove" aria-label="Remove this stage" title="Remove stage" hidden>×</button>
      </div>
    </div>
  `;
}

export async function renderNewCase() {
  await loadData();
  const canManageDoctors = ['admin', 'management', 'reception'].includes(document.body.dataset.role);
  const { data: deliverySettings } = await supabase.from('settings').select('minimum_working_days,daily_dispatch_capacity').eq('id', 1).maybeSingle();
  const minimumWorkingDays = deliverySettings?.minimum_working_days != null && Number.isInteger(Number(deliverySettings.minimum_working_days))
    ? Math.max(0, Number(deliverySettings.minimum_working_days))
    : DEFAULT_DELIVERY_PREFERENCES.minimum_working_days;
  const suggestedDeliveryDate = minimumDeliveryDate(today(), minimumWorkingDays);
  const dailyDispatchCapacity = deliverySettings?.daily_dispatch_capacity != null && Number.isInteger(Number(deliverySettings.daily_dispatch_capacity))
    ? Number(deliverySettings.daily_dispatch_capacity) : null;
  const isReceptionAccount = document.body.classList.contains('is-reception');
  const relatedCases = allCases.filter(c => /^[0-9]{10}$/.test(c.patient_identifier || ''));

  return `
    <div class="page-header">
      <div class="page-header-left">
        <a href="#/cases" class="back-link">← Cases</a>
        <a href="#/" class="back-link">Check delivery calendar</a>
        <h3>New Case</h3>
      </div>
    </div>

    <form id="case-form" class="case-form" novalidate>
      <div class="form-card neu-card">
        <div class="form-section">
          <div class="section-head"><h4>Case details</h4></div>
          <p id="case-msg" class="case-form-message" aria-live="polite"></p>
          <div class="form-grid">
            <label class="field"><span>Received</span>
              <input type="date" id="f-received" value="${today()}" required /></label>
            <label class="field"><span>Estimated delivery</span>
              <input type="date" id="f-delivery" data-minimum-working-days="${minimumWorkingDays}" data-daily-capacity="${dailyDispatchCapacity ?? ''}" min="${suggestedDeliveryDate}" value="${suggestedDeliveryDate}" ${isReceptionAccount ? 'required' : ''} />
              <small id="delivery-estimate-hint">Earliest estimate: ${fmtDate(suggestedDeliveryDate)} (${minimumWorkingDays} working days, Monday to Friday).</small></label>
            <div class="field">
              <label class="case-field-label" for="f-doctor">Doctor</label>
              <select id="f-doctor" required>
                <option value="">Select a doctor</option>
                ${doctorOptions()}
              </select>
              <small>The selected doctor name is saved on every new case.</small>
              ${canManageDoctors ? '<button type="button" class="btn-ghost case-add-doctor" id="toggle-new-doctor">+ Add new doctor</button>' : ''}
            </div>
            <label class="field"><span>Patient name</span><input type="text" id="f-patient-name" maxlength="160" autocomplete="name" required placeholder="Enter patient full name" /><small>Stored with the reusable Patient ID and shown on bills and labels.</small></label>
            <label class="field"><span>Assigned tray <small class="case-optional-label">Optional</small></span>
              <select id="f-tray">${trayOptions('', false, suggestedDeliveryDate)}</select><small>Choose any active tray marked for the estimated delivery day. Capacity is shown; leave blank to file it later in Cases.</small></label>
            ${renderArchUnitFields('f')}
            <label class="field"><span>Patient ID <small class="case-optional-label">10 digits</small></span>
              <input type="text" id="f-patient" inputmode="numeric" pattern="[0-9]{10}" maxlength="10" autocomplete="off" placeholder="Leave blank to generate" aria-describedby="patient-id-help" />
              <small id="patient-id-help">A new unique Patient ID is generated when blank. Enter an existing 10-digit ID to reuse it.</small></label>
            <label class="field"><span>Linked original case <small class="case-optional-label">Correction / repeat only</small></span>
              <select id="f-related-case"><option value="">New, unrelated case</option>${relatedCases.map(c => `<option value="${escapeAttr(c.id)}" data-patient="${escapeAttr(c.patient_identifier)}">${escapeHtml(c.patient_name || 'Patient name needed')} · ${escapeHtml(c.patient_identifier)} · ${escapeHtml(c.unit_code || 'Unit pending')} · ${escapeHtml(c.doctor_name)} · ${fmtShort(c.received_date)} · ${escapeHtml(c.status)}</option>`).join('')}</select>
              <small>Choose an existing case to preserve its history and reuse the same Patient ID.</small></label>
            <label class="field"><span>Related case type</span><select id="f-related-type" disabled><option value="">Not a correction or repeat</option><option value="correction">Correction</option><option value="repeat">Repeat</option></select></label>
            <label class="field"><span>Reason for correction / repeat</span><textarea id="f-related-reason" rows="2" maxlength="1000" disabled placeholder="Required for a linked case"></textarea></label>
          </div>
          <details class="case-optional-details">
            <summary><span>More details</span><small>Case notes</small></summary>
            <div class="form-grid">
              <label class="field case-notes-field"><span>Notes</span>
                <textarea id="f-notes" rows="3"></textarea></label>
            </div>
          </details>
          ${canManageDoctors ? `
            <div class="doctor-create-panel" id="new-doctor-panel" hidden>
              <div><strong>Add doctor profile</strong><small>A unique doctor ID will be generated automatically.</small></div>
              <div class="form-grid">
                <label class="field"><span>Doctor name</span><input id="new-doctor-name" type="text" maxlength="160" autocomplete="organization-title" /></label>
                <label class="field"><span>Clinic (optional)</span><input id="new-doctor-clinic" type="text" maxlength="160" autocomplete="organization" /></label>
              </div>
              <div class="form-actions"><button type="button" class="btn-ghost" id="cancel-new-doctor">Cancel</button><button type="button" class="btn-primary" id="save-new-doctor">Save doctor</button></div>
              <p class="auth-msg" id="new-doctor-msg" aria-live="polite"></p>
            </div>` : ''}
        </div>

        <div class="form-section">
          <div class="section-head">
            <h4>Stages</h4>
            <button type="button" class="btn-ghost" id="add-stage">+ Add stage</button>
          </div>
          <div id="stages-list"></div>
          <div class="case-total-row"><span>Case total</span><b id="case-total">${formatMoney(0)}</b></div>
        </div>

        <div class="form-actions">
          <a href="#/cases" class="btn-ghost">Cancel</a>
          <button type="submit" class="btn-ghost" id="save-add-case">Save &amp; Add Another</button>
          <button type="submit" class="btn-primary" id="save-case">Save Case</button>
        </div>
      </div>
    </form>
  `;
}

export function wireNewCase() {
  const form = document.getElementById('case-form');
  const msg  = document.getElementById('case-msg');
  const saveBtn = document.getElementById('save-case');
  const saveAddBtn = document.getElementById('save-add-case');
  const stagesList = document.getElementById('stages-list');
  const totalEl = document.getElementById('case-total');
  const doctorSelect = document.getElementById('f-doctor');
  const patientInput = document.getElementById('f-patient');
  const patientNameInput = document.getElementById('f-patient-name');
  const relatedCaseSelect = document.getElementById('f-related-case');
  const relatedTypeSelect = document.getElementById('f-related-type');
  const relatedReasonInput = document.getElementById('f-related-reason');
  const archUnits = wireArchUnitFields(form, 'f');

  relatedCaseSelect?.addEventListener('change', () => {
    const parent = allCases.find(item => item.id === relatedCaseSelect.value);
    const linked = Boolean(parent);
    relatedTypeSelect.disabled = !linked;
    relatedReasonInput.disabled = !linked;
    relatedTypeSelect.required = linked;
    relatedReasonInput.required = linked;
    patientInput.readOnly = linked;
    if (linked) {
      patientInput.value = parent.patient_identifier;
      patientNameInput.value = parent.patient_name || '';
      patientNameInput.readOnly = Boolean(parent.patient_name);
      document.getElementById('patient-id-help').textContent = `Linked case selected: this new case will reuse Patient ID ${parent.patient_identifier} and the patient's current registered name.`;
    } else {
      patientInput.value = '';
      patientNameInput.value = '';
      patientNameInput.readOnly = false;
      document.getElementById('patient-id-help').textContent = 'A new unique Patient ID is generated when blank. Enter an existing 10-digit ID to reuse it.';
    }
  });
  const intakeDelivery = document.getElementById('f-delivery');
  const intakeTray = document.getElementById('f-tray');
  intakeDelivery?.addEventListener('change', () => {
    const keep = caseTrays.find(tray => tray.id === intakeTray?.value && Number(tray.day_of_month) === Number(intakeDelivery.value.slice(8,10)))?.id || '';
    if (intakeTray) intakeTray.innerHTML = trayOptions(keep, false, intakeDelivery.value);
  });
  const doctorPanel = document.getElementById('new-doctor-panel');
  const doctorNameInput = document.getElementById('new-doctor-name');
  const doctorClinicInput = document.getElementById('new-doctor-clinic');
  const doctorMessage = document.getElementById('new-doctor-msg');
  const saveDoctorButton = document.getElementById('save-new-doctor');

  document.getElementById('toggle-new-doctor')?.addEventListener('click', () => {
    if (!doctorPanel) return;
    doctorPanel.hidden = !doctorPanel.hidden;
    if (!doctorPanel.hidden) doctorNameInput?.focus();
  });
  document.getElementById('cancel-new-doctor')?.addEventListener('click', () => {
    if (doctorPanel) doctorPanel.hidden = true;
    if (doctorMessage) { doctorMessage.textContent = ''; doctorMessage.className = 'auth-msg'; }
  });
  saveDoctorButton?.addEventListener('click', async () => {
    const name = doctorNameInput?.value.trim() ?? '';
    const clinicName = doctorClinicInput?.value.trim() ?? '';
    if (!name) {
      doctorMessage.textContent = 'Enter a doctor name.';
      doctorMessage.className = 'auth-msg error';
      doctorNameInput?.focus();
      return;
    }
    saveDoctorButton.disabled = true;
    saveDoctorButton.textContent = 'Saving…';
    doctorMessage.textContent = '';
    try {
      const { data, error } = await supabase.rpc('create_doctor', {
        p_name: name,
        p_clinic_name: clinicName || null,
      });
      if (error) throw error;
      const doctor = Array.isArray(data) ? data[0] : data;
      if (!doctor?.id) throw new Error('Doctor profile was not returned. Refresh and try again.');
      let option = [...doctorSelect.options].find(item => item.value === doctor.id);
      if (!option) {
        option = document.createElement('option');
        option.value = doctor.id;
        option.dataset.name = doctor.name;
        option.textContent = `${doctor.doctor_code} · ${doctor.name}${doctor.clinic_name ? ` · ${doctor.clinic_name}` : ''}`;
        doctorSelect.append(option);
      }
      doctorSelect.value = doctor.id;
      doctorNameInput.value = '';
      doctorClinicInput.value = '';
      doctorPanel.hidden = true;
      notify(`Doctor saved · ${doctor.doctor_code}`);
    } catch (error) {
      doctorMessage.textContent = error.message || 'Could not save doctor.';
      doctorMessage.className = 'auth-msg error';
    } finally {
      saveDoctorButton.disabled = false;
      saveDoctorButton.textContent = 'Save doctor';
    }
  });

  function updateRemoveButtons() {
    const rows = stagesList.querySelectorAll('.stage-row');
    rows.forEach(row => {
      const btn = row.querySelector('.stage-remove');
      if (btn) btn.hidden = rows.length === 1;
    });
  }

  function recalcTotals() {
    let total = 0;
    stagesList.querySelectorAll('.stage-row').forEach(row => {
      const qty = Number(row.querySelector('.stage-qty').value) || 0;
      const opt = row.querySelector('.stage-type').selectedOptions[0];
      const price = opt && opt.value ? Number(opt.dataset.price) || 0 : 0;
      total += qty * price;
      row.querySelector('.stage-price').value = formatMoney(qty * price);
    });
    totalEl.textContent = formatMoney(total);
  }

  function addStage(focusNewStage = false) {
    const wrap = document.createElement('div');
    wrap.innerHTML = stageRowHtml();
    const row = wrap.firstElementChild;
    stagesList.appendChild(row);
    updateRemoveButtons();
    recalcTotals();
    if (focusNewStage) row.querySelector('.stage-type')?.focus();
  }

  stagesList.addEventListener('change', recalcTotals);
  stagesList.addEventListener('input',  recalcTotals);
  stagesList.addEventListener('click', (e) => {
    if (e.target.classList.contains('stage-remove')) {
      e.target.closest('.stage-row').remove();
      updateRemoveButtons();
      recalcTotals();
    }
  });
  document.getElementById('add-stage').onclick = () => addStage(true);

  form.querySelectorAll('input[type="date"]').forEach(inp => {
    inp.addEventListener('click', () => {
      if (typeof inp.showPicker === 'function') { try { inp.showPicker(); } catch {} }
    });
  });
  const receivedInput = document.getElementById('f-received');
  const deliveryInput = document.getElementById('f-delivery');
  const estimateHint = document.getElementById('delivery-estimate-hint');
  const minimumDays = Number(deliveryInput.dataset.minimumWorkingDays) || 0;
  const updateDeliveryMinimum = () => {
    if (!receivedInput.value) return;
    const earliest = minimumDeliveryDate(receivedInput.value, minimumDays);
    deliveryInput.min = earliest;
    if (deliveryInput.value && deliveryInput.value < earliest) deliveryInput.value = earliest;
    if (estimateHint) estimateHint.textContent = `Earliest estimate: ${fmtDate(earliest)} (${minimumDays} working days, Monday to Friday).`;
    checkDeliveryCapacity();
  };
  const dailyCapacity = deliveryInput.dataset.dailyCapacity ? Number(deliveryInput.dataset.dailyCapacity) : null;
  const checkDeliveryCapacity = async () => {
    deliveryInput.setCustomValidity('');
    if (!document.body.classList.contains('is-reception') || !dailyCapacity || !deliveryInput.value) return;
    const checkedDate = deliveryInput.value;
    const { count, error } = await supabase.from('cases').select('id', { count: 'exact', head: true })
      .eq('delivery_date', checkedDate);
    if (error || deliveryInput.value !== checkedDate) return;
    const scheduled = count || 0;
    const remaining = Math.max(0, dailyCapacity - scheduled);
    deliveryInput.setCustomValidity(remaining ? '' : `This date has reached its ${dailyCapacity}-case dispatch cap.`);
    if (estimateHint) estimateHint.textContent = `Earliest estimate: ${fmtDate(deliveryInput.min)} (${minimumDays} working days). ${scheduled} of ${dailyCapacity} cases scheduled; ${remaining} places left.`;
  };
  receivedInput.addEventListener('change', updateDeliveryMinimum);
  deliveryInput.addEventListener('change', checkDeliveryCapacity);
  checkDeliveryCapacity();

  addStage();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    msg.className = 'case-form-message';
    if (!form.reportValidity()) {
      msg.textContent = 'Complete the highlighted required fields before saving.';
      msg.className = 'case-form-message error';
      return;
    }
    const stages = [...stagesList.querySelectorAll('.stage-row')].map((row, i) => {
      const opt = row.querySelector('.stage-type').selectedOptions[0];
      return {
        position:   i,
        case_type:  opt?.dataset.type ?? '',
        label:      opt?.dataset.label ?? '',
        unit_price: Number(opt?.dataset.price ?? 0),
        quantity:   Number(row.querySelector('.stage-qty').value) || 1,
      };
    }).filter(s => s.case_type);

    if (!stages.length) {
      msg.textContent = 'Add at least one stage with a case type.';
      msg.className = 'case-form-message error';
      return;
    }
    const archUnitError = archUnits.validate();
    if (archUnitError) {
      msg.textContent = archUnitError;
      msg.className = 'case-form-message error';
      archUnits.focus();
      return;
    }
    const selectedDeliveryDate = deliveryInput.value;
    const earliestDeliveryDate = minimumDeliveryDate(receivedInput.value, minimumDays);
    if (selectedDeliveryDate && !isDeliveryDateAvailable(selectedDeliveryDate, earliestDeliveryDate)) {
      msg.textContent = `Choose a weekday on or after ${fmtDate(earliestDeliveryDate)}.`;
      msg.className = 'case-form-message error';
      deliveryInput.focus();
      return;
    }

    const isSaveAndAdd = e.submitter?.id === 'save-add-case';
    saveBtn.disabled = true;
    saveAddBtn.disabled = true;
    if (isSaveAndAdd) saveAddBtn.textContent = 'Saving…';
    else saveBtn.textContent = 'Saving…';
    try {
      const { data: { user: signedInUser }, error: userError } = await supabase.auth.getUser();
      if (userError || !signedInUser) throw new Error(userError?.message || 'Your session expired. Sign in again.');

      const casePayload = {
        received_date:      document.getElementById('f-received').value,
        delivery_date:      document.getElementById('f-delivery').value || null,
        doctor_id:          doctorSelect.value || null,
        doctor_name:        doctorSelect.selectedOptions[0]?.dataset.name ?? '',
        patient_identifier: document.getElementById('f-patient').value.trim() || null,
        patient_name: patientNameInput.value.trim(),
        tray_id:            document.getElementById('f-tray').value || null,
        arch:               archUnits.arch(),
        tooth_units:        archUnits.units(),
        notes:              document.getElementById('f-notes').value.trim() || null,
      };
      const stagePayload = stages.map((st, index) => ({ ...st, position: index }));

      // One transaction: the case, its stages, and (when selected) relationship
      // to the original case are saved together or not at all.
      let createdCaseId = null;
      const relatedCaseId = relatedCaseSelect.value || null;
      const createResult = relatedCaseId
        ? await supabase.rpc('create_related_case_with_stages', {
            p_case: casePayload,
            p_stages: stagePayload,
            p_parent_case_id: relatedCaseId,
            p_relationship_type: relatedTypeSelect.value,
            p_reason: relatedReasonInput.value.trim(),
          })
        : await supabase.rpc('create_case_with_stages', {
            p_case: casePayload,
            p_stages: stagePayload,
          });
      const createError = createResult.error;
      createdCaseId = createResult.data;
      if (createError && (!isMissingRpcError(createError) || relatedCaseId)) throw new Error(createError.message);

      if (createError) {
        // Older database without the function: save the case, then the stages,
        // and leave a visible note if the stages did not survive.
        const { data: caseRow, error: caseErr } = await supabase.from('cases').insert({
          ...casePayload,
          ...(document.body.classList.contains('is-reception') ? { created_by: signedInUser.id } : {}),
          status: 'in-queue',
        }).select().single();
        if (caseErr) throw new Error(caseErr.message);
        createdCaseId = caseRow.id;

        const { error: stageErr } = await supabase.from('case_stages')
          .insert(stages.map(st => ({ ...st, case_id: caseRow.id })));
        if (stageErr) {
          // A case row can never be deleted once its audit event exists, so mark it
          // visibly instead of pretending the intake never happened.
          await supabase.from('cases')
            .update({ notes: `Incomplete intake: stages were not saved (${stageErr.message}). Re-enter the stages or archive this case.` })
            .eq('id', caseRow.id);
          throw new Error(`${stageErr.message} The case itself was saved — find it in the case list and re-enter its stages.`);
        }
      }

      casesPage = 1;
      let savedPatientId = casePayload.patient_identifier;
      if (createdCaseId) {
        const { data: savedIdentity } = await supabase.from('cases').select('patient_identifier,patient_name,unit_code').eq('id', createdCaseId).maybeSingle();
        savedPatientId = savedIdentity?.patient_identifier || savedPatientId;
        casePayload.patient_name = savedIdentity?.patient_name || casePayload.patient_name;
        casePayload.unit_code = savedIdentity?.unit_code || null;
      }
      if (isSaveAndAdd) {
        document.getElementById('f-patient').value = '';
        patientNameInput.value = '';
        patientNameInput.readOnly = false;
        relatedCaseSelect.value = '';
        relatedCaseSelect.dispatchEvent(new Event('change'));
        relatedTypeSelect.value = '';
        relatedReasonInput.value = '';
        document.getElementById('f-notes').value = '';
        document.getElementById('f-tray').value = '';
        archUnits.reset();
        form.querySelector('.case-optional-details').open = true;
        stagesList.replaceChildren();
        addStage();
        msg.textContent = `Case saved for ${casePayload.patient_name} · Patient ID ${savedPatientId || 'pending'} · Unit ${casePayload.unit_code || 'pending'}. Add the next case details below.`;
        msg.className = 'case-form-message success';
        notify(`Case created for ${casePayload.patient_name} · Patient ID ${savedPatientId || 'pending'}`);
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Case';
        saveAddBtn.disabled = false;
        saveAddBtn.textContent = 'Save & Add Another';
        document.getElementById('f-patient').focus();
        checkDeliveryCapacity();
        return;
      }
      notify(`Case created for ${casePayload.patient_name} · Patient ID ${savedPatientId || 'pending'}`);
      window.location.hash = '#/cases';
    } catch (error) {
      const message = error?.message || 'Could not create this case. Check the required fields and try again.';
      msg.textContent = message;
      msg.className = 'case-form-message error';
      notify(message, { type: 'error' });
      msg.scrollIntoView({ behavior: 'smooth', block: 'center' });
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Case';
      saveAddBtn.disabled = false;
      saveAddBtn.textContent = 'Save & Add Another';
    }
  });
}
