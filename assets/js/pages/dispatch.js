import { supabase } from '../supabase.js?v=20261212-ui';
import { barcode39Svg } from '../barcode39.js?v=20261213-trays';
import { notify } from '../ui-feedback.js?v=20261212-1';
import { renderDeliveryPlanner, wireDeliveryPlanner } from './delivery-planning.js?v=20261216-tray-agent-board';

let cases = [];
let caseRecords = [];
let trays = [];
let dispatches = [];
let items = [];
let scheduledCases = [];
let dailyCapacity = null;
let selectedDate = '';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const dateLabel = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';
const codeLabel = code => `<span class="tray-barcode">${barcode39Svg(code)}</span>`;

async function loadDispatchData() {
  const [caseResult, trayResult, dispatchResult, itemResult, scheduledResult, settingsResult] = await Promise.all([
    supabase.from('cases').select('id,doctor_name,patient_identifier,delivery_date,status,tray_id,case_stages(case_type)').order('delivery_date').limit(5000),
    supabase.from('dispatch_trays').select('id,tray_code,active,created_at').order('tray_code'),
    supabase.from('dispatches').select('id,dispatch_ref,tray_id,delivery_date,destination,method,courier_name,status,dispatched_at').order('created_at', { ascending: false }).limit(150),
    supabase.from('dispatch_items').select('id,dispatch_id,case_id,tray_slot,outcome').limit(2000),
    supabase.from('cases').select('id,delivery_date,status').not('delivery_date', 'is', null).limit(5000),
    supabase.from('settings').select('daily_dispatch_capacity').eq('id', 1).maybeSingle(),
  ]);
  const failed = [caseResult, trayResult, dispatchResult, itemResult, scheduledResult, settingsResult].find(result => result.error);
  if (failed) throw failed.error;
  caseRecords = caseResult.data ?? [];
  cases = caseRecords.filter(item => item.status === 'ready-for-dispatch');
  trays = trayResult.data ?? [];
  dispatches = dispatchResult.data ?? [];
  items = itemResult.data ?? [];
  scheduledCases = scheduledResult.data ?? [];
  dailyCapacity = settingsResult.data?.daily_dispatch_capacity != null ? Number(settingsResult.data.daily_dispatch_capacity) : null;
  if (!selectedDate) selectedDate = cases.find(item => item.delivery_date)?.delivery_date || new Date().toISOString().slice(0, 10);
}

function activeDispatchCaseIds() {
  const openDispatchIds = new Set(dispatches.filter(dispatch => ['preparing','dispatched','in-transit','delivery-failed'].includes(dispatch.status)).map(dispatch => dispatch.id));
  return new Set(items.filter(item => openDispatchIds.has(item.dispatch_id) || ['planned','handed-over'].includes(item.outcome)).map(item => item.case_id));
}

function renderReadyCases() {
  const rows = cases.filter(item => item.delivery_date === selectedDate);
  const activeIds = activeDispatchCaseIds();
  return rows.map(item => {
    const tray = trays.find(row => row.id === item.tray_id);
    return `<label class="dispatch-case-choice"><input type="checkbox" name="case_ids" value="${escape(item.id)}" ${activeIds.has(item.id) ? 'disabled' : ''}/><span><b>${escape(item.patient_identifier || item.doctor_name || 'Case')}</b><small>${escape(item.doctor_name)} · ${(item.case_stages || []).map(stage => escape(stage.case_type)).join(', ')} · ${tray ? `Assigned ${escape(tray.tray_code)}` : 'No tray assigned'}</small></span><time>${dateLabel(item.delivery_date)}</time></label>`;
  }).join('') || '<p class="empty-row">No completed cases are scheduled for this date.</p>';
}

function activeDispatchTrayIds() {
  return new Set(dispatches.filter(dispatch => ['preparing','dispatched','in-transit','delivery-failed'].includes(dispatch.status)).map(dispatch => dispatch.tray_id).filter(Boolean));
}

function renderTrayInventory() {
  const openTrayIds = activeDispatchTrayIds();
  const unassignedDispatchCases = activeDispatchCaseIds();
  const ready = cases.filter(item => !unassignedDispatchCases.has(item.id));
  const trayRows = trays.map(tray => {
    const assigned = caseRecords.filter(item => item.tray_id === tray.id && ['in-queue','received','in-production','quality-check','ready-for-dispatch'].includes(item.status)).length;
    const open = openTrayIds.has(tray.id);
    const status = !tray.active ? 'Inactive' : open ? 'On dispatch' : assigned ? `${assigned}/30 cases assigned` : 'Available';
    return `<div class="dispatch-inventory-tray"><b>${escape(tray.tray_code)}</b><span>${status}</span>${tray.active ? `<button type="button" class="btn-ghost" data-print-tray="${escape(tray.tray_code)}">Print label</button>` : ''}</div>`;
  }).join('');
  const caseRows = ready.map(item => {
    const tray = trays.find(row => row.id === item.tray_id);
    return `<div class="dispatch-inventory-case"><span><b>${escape(item.patient_identifier || item.doctor_name || 'Case')}</b><small>${escape(item.doctor_name)} · ${(item.case_stages || []).map(stage => escape(stage.case_type)).join(', ')}</small></span><span class="dispatch-assigned-tray">${tray ? escape(tray.tray_code) : 'No tray assigned'}</span><time>${dateLabel(item.delivery_date)}</time></div>`;
  }).join('');
  return `<section class="dispatch-inventory"><div class="dispatch-inventory-column"><h2>Available ready cases <small>${ready.length}</small></h2>${caseRows || '<p class="empty-row">No unassigned ready cases.</p>'}</div><div class="dispatch-inventory-column"><h2>Tray pool <small>${trays.filter(tray => tray.active && !openTrayIds.has(tray.id)).length} available</small></h2>${trayRows || '<p class="empty-row">No default trays are registered.</p>'}</div></section>`;
}

function renderRuns() {
  return dispatches.map(dispatch => {
    const tray = trays.find(item => item.id === dispatch.tray_id);
    const runItems = items.filter(item => item.dispatch_id === dispatch.id);
    return `<article class="dispatch-run-card"><header><div><span class="badge badge-primary">${escape(dispatch.status)}</span><h3>${escape(dateLabel(dispatch.delivery_date))} · ${escape(dispatch.destination)}</h3><p>${escape(tray?.tray_code || dispatch.dispatch_ref)} · ${runItems.length}/30 slots · ${escape(dispatch.method)}${dispatch.courier_name ? ` · ${escape(dispatch.courier_name)}` : ''}</p></div>${dispatch.status === 'preparing' ? `<button class="btn-primary" data-handover="${escape(dispatch.id)}">Mark tray dispatched</button>` : ['dispatched','in-transit'].includes(dispatch.status) ? `<button class="btn-ghost" data-delivered="${escape(dispatch.id)}">Confirm delivered</button>` : `<small>${dispatch.dispatched_at ? `Handed over ${new Date(dispatch.dispatched_at).toLocaleString('en-IN')}` : ''}</small>`}</header><div class="dispatch-slot-grid">${runItems.sort((a,b)=>a.tray_slot-b.tray_slot).map(item=>{const record=caseRecords.find(row=>row.id===item.case_id);return `<span><b>${String(item.tray_slot || '—').padStart(2,'0')}</b>${escape(record?.patient_identifier || record?.doctor_name || 'Case')}</span>`}).join('')}</div></article>`;
  }).join('') || '<p class="empty-row">No trays have been dispatched yet.</p>';
}

export async function renderDispatch() {
  await loadDispatchData();
  const role = document.body.dataset.role;
  const canRegister = ['admin','management','reception','dispatcher'].includes(role);
  const canPlanRoutes = ['admin','management','dispatcher'].includes(role);
  const deliveryPlanner = canPlanRoutes ? await renderDeliveryPlanner() : '';
  const readyDates = [...new Set(cases.map(item => item.delivery_date).filter(Boolean))].sort();
  if (readyDates.length && !readyDates.includes(selectedDate)) selectedDate = readyDates[0];
  return `<section class="dispatch-page"><header class="ops-page-heading"><div><h1>Dispatch</h1><p>Move ready clinic cases to an agent, then set the order of clinic visits.</p></div></header>
    ${deliveryPlanner}
    ${renderTrayInventory()}
    ${canRegister ? `<details class="dispatch-tray-register dispatch-manage-trays"><summary>Manage trays and pack ready cases · default tray pool available</summary><form id="tray-register-form"><label class="field"><span>Register a tray barcode</span><input name="tray_code" required pattern="TRAY-[A-Z0-9]{4,12}" placeholder="TRAY-0001" maxlength="17"/><small>Register and print a label for a physical tray.</small></label><button class="btn-ghost" type="submit">Register tray</button></form><div id="tray-label"></div><div class="registered-tray-list">${trays.map(tray => `<div><span>${escape(tray.tray_code)}${tray.active ? '' : ' · inactive'}</span><button type="button" class="btn-ghost" data-print-tray="${escape(tray.tray_code)}">Print label</button></div>`).join('') || '<p class="empty-row">No trays registered yet.</p>'}</div>
      <section class="dispatch-builder"><header><div><h2>Pack ready cases into a tray</h2><p>Select completed cases and record which tray they are in. Each tray has 30 numbered positions.</p></div></header>
        <p>${dailyCapacity == null ? `${(scheduledCases || []).filter(item=>item.delivery_date===selectedDate).length} cases currently scheduled.` : `${(scheduledCases || []).filter(item=>item.delivery_date===selectedDate).length} of ${dailyCapacity} cases scheduled for this date.`}</p>
        <form id="dispatch-create-form"><div class="form-grid"><label class="field"><span>Scan tray barcode</span><input name="tray_code" list="tray-codes" required autocomplete="off" placeholder="Scan or choose a tray"/><datalist id="tray-codes">${trays.filter(tray=>tray.active&&!activeDispatchTrayIds().has(tray.id)).map(tray=>`<option value="${escape(tray.tray_code)}"></option>`).join('')}</datalist></label><label class="field"><span>Dispatch date</span><select name="delivery_date" id="dispatch-date" required>${readyDates.map(date=>`<option value="${escape(date)}" ${date===selectedDate?'selected':''}>${dateLabel(date)}</option>`).join('') || `<option value="${escape(selectedDate)}">${dateLabel(selectedDate)}</option>`}</select></label><label class="field"><span>Destination</span><input name="destination" maxlength="160" required/></label><label class="field"><span>Delivery method</span><input name="method" maxlength="80" placeholder="Agent or courier" required/></label><label class="field"><span>Courier / person (optional)</span><input name="courier_name" maxlength="120"/></label></div><fieldset class="dispatch-case-fieldset"><legend>Ready cases for ${dateLabel(selectedDate)}</legend><div id="dispatch-case-options">${renderReadyCases()}</div></fieldset><button type="submit" class="btn-primary" ${!trays.some(tray=>tray.active&&!activeDispatchTrayIds().has(tray.id))||!cases.length?'disabled':''}>Pack selected cases</button><p class="auth-msg" id="dispatch-message"></p></form>
      </section>
      <section class="dispatch-runs"><h2>Current and recent tray records</h2><div class="dispatch-run-list">${renderRuns()}</div></section>
    </details>` : ''}
  </section>`;
}

export function wireDispatch() {
  const root = document.getElementById('app');
  if (!root || root.dataset.dispatchWired) return;
  root.dataset.dispatchWired = 'true';
  wireDeliveryPlanner();
  root.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.target.name !== 'tray_code' || !event.target.closest('#dispatch-create-form')) return;
    event.preventDefault();
    document.getElementById('dispatch-date')?.focus();
  });
  root.addEventListener('change', event => {
    if (event.target.id === 'dispatch-date') {
      selectedDate = event.target.value;
      const panel = document.getElementById('dispatch-case-options');
      if (panel) panel.innerHTML = renderReadyCases();
      const legend = document.querySelector('.dispatch-case-fieldset legend');
      if (legend) legend.textContent = `Completed cases for ${dateLabel(selectedDate)}`;
      return;
    }
    if (event.target.name === 'case_ids') {
      const selectedIds = [...root.querySelectorAll('#dispatch-create-form input[name="case_ids"]:checked')].map(input => input.value);
      const selectedCases = cases.filter(item => selectedIds.includes(item.id));
      const trayIds = [...new Set(selectedCases.map(item => item.tray_id).filter(Boolean))];
      if (trayIds.length === 1) {
        const assignedTray = trays.find(tray => tray.id === trayIds[0]);
        const trayInput = root.querySelector('#dispatch-create-form input[name="tray_code"]');
        if (assignedTray && trayInput && !trayInput.value.trim()) trayInput.value = assignedTray.tray_code;
      }
    }
  });
  root.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id === 'tray-register-form') {
      event.preventDefault();
      const code = new FormData(form).get('tray_code').toString().trim().toUpperCase();
      const { error } = await supabase.rpc('register_dispatch_tray', { p_tray_code: code });
      if (error) { notify(error.message, { type: 'error' }); return; }
      form.reset();
      notify('Tray registered');
      const html = await renderDispatch();
      root.innerHTML = html;
      const trayDetails = root.querySelector('.dispatch-tray-register');
      if (trayDetails) trayDetails.open = true;
      document.getElementById('tray-label').innerHTML = `<div class="tray-label-preview"><b>${escape(code)}</b>${codeLabel(code)}<button type="button" class="btn-ghost" data-print-tray="${escape(code)}">Print tray label</button></div>`;
      return;
    }
    if (form.id !== 'dispatch-create-form') return;
    event.preventDefault();
    const data = new FormData(form);
    const selected = data.getAll('case_ids').map(String);
    if (!selected.length) { notify('Choose at least one completed case.', { type: 'error' }); return; }
    const trayCode = data.get('tray_code').toString().trim().toUpperCase();
    const trayId = trays.find(tray => tray.tray_code === trayCode)?.id;
    if (cases.some(item => selected.includes(item.id) && item.tray_id && item.tray_id !== trayId)) {
      notify('Selected cases include a preassigned tray. Pack them using that tray, or change the assignment on the case first.', { type: 'error' }); return;
    }
    const { error } = await supabase.rpc('create_tray_dispatch', {
      p_tray_code: trayCode,
      p_delivery_date: data.get('delivery_date'), p_destination: data.get('destination'), p_method: data.get('method'),
      p_courier_name: data.get('courier_name') || null, p_case_ids: selected,
    });
    if (error) { notify(error.message, { type: 'error' }); return; }
    notify('Tray packed and recorded');
    root.innerHTML = await renderDispatch();
  });
  root.addEventListener('click', async event => {
    const handover = event.target.closest('[data-handover]');
    if (handover) {
      handover.disabled = true;
      const { error } = await supabase.rpc('update_dispatch_workflow', { p_dispatch_id: handover.dataset.handover, p_status: 'dispatched', p_tracking_reference: null, p_delivery_note: null });
      if (error) { handover.disabled = false; notify(error.message, { type: 'error' }); return; }
      notify('Tray marked as dispatched');
      root.innerHTML = await renderDispatch();
      return;
    }
    const delivered = event.target.closest('[data-delivered]');
    if (delivered) {
      delivered.disabled = true;
      const { error } = await supabase.rpc('update_dispatch_workflow', { p_dispatch_id: delivered.dataset.delivered, p_status: 'delivered', p_tracking_reference: null, p_delivery_note: null });
      if (error) { delivered.disabled = false; notify(error.message, { type: 'error' }); return; }
      notify('Delivery confirmed');
      root.innerHTML = await renderDispatch();
      return;
    }
    const print = event.target.closest('[data-print-tray]');
    if (print) {
      const code = print.dataset.printTray;
      const svg = barcode39Svg(code);
      const popup = window.open('', '_blank', 'width=420,height=260');
      if (!popup) { notify('Allow pop-ups to print this tray label.', { type: 'error' }); return; }
      popup.document.write(`<html><head><title>${escape(code)}</title><style>body{font:16px Arial;text-align:center;padding:24px}svg{width:320px;height:auto}</style></head><body><h2>${escape(code)}</h2>${svg}<script>window.onload=()=>window.print()</script></body></html>`);
      popup.document.close();
    }
  });
}
