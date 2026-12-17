import { supabase } from '../supabase.js?v=20261212-ui';
import { barcode39Svg } from '../barcode39.js?v=20261213-trays';
import { notify } from '../ui-feedback.js?v=20261212-1';
import { changeDeliveryPlanningDate, renderDeliveryPlanner, setDeliveryPlanningDate, wireDeliveryPlanner } from './delivery-planning.js?v=20261217-sequential-wizard';

let cases = [];
let caseRecords = [];
let trays = [];
let dispatches = [];
let items = [];
let routeAssignedCaseIds = new Set();
let scheduledCases = [];
let dailyCapacity = null;
let selectedDate = '';
let selectedTrayId = '';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const dateLabel = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';
const codeLabel = code => `<span class="tray-barcode">${barcode39Svg(code)}</span>`;

async function refreshDispatchView(focusStep = null) {
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = await renderDispatch();
  if (focusStep) {
    const step = focusStep === 'active'
      ? root.querySelector('.dispatch-wizard-step[open]')
      : root.querySelector(`[data-wizard-step="${focusStep}"]`);
    if (step) {
      step.open = true;
      requestAnimationFrame(() => step.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  }
}

async function loadDispatchData() {
  const canPlanRoutes = ['admin','management','dispatcher'].includes(document.body.dataset.role);
  const routeAssignmentsRequest = canPlanRoutes
    ? supabase.from('delivery_stop_cases').select('case_id').limit(5000)
    : Promise.resolve({ data: [], error: null });
  const [caseResult, trayResult, dispatchResult, itemResult, scheduledResult, settingsResult, routeAssignmentsResult] = await Promise.all([
    supabase.from('cases').select('id,doctor_name,patient_identifier,delivery_date,status,tray_id,case_stages(case_type)').order('delivery_date').limit(5000),
    supabase.from('dispatch_trays').select('id,tray_code,active,created_at').order('tray_code'),
    supabase.from('dispatches').select('id,dispatch_ref,tray_id,delivery_date,destination,method,courier_name,status,dispatched_at').order('created_at', { ascending: false }).limit(150),
    supabase.from('dispatch_items').select('id,dispatch_id,case_id,tray_slot,outcome').limit(2000),
    supabase.from('cases').select('id,delivery_date,status').not('delivery_date', 'is', null).limit(5000),
    supabase.from('settings').select('daily_dispatch_capacity').eq('id', 1).maybeSingle(),
    routeAssignmentsRequest,
  ]);
  const failed = [caseResult, trayResult, dispatchResult, itemResult, scheduledResult, settingsResult, routeAssignmentsResult].find(result => result.error);
  if (failed) throw failed.error;
  caseRecords = caseResult.data ?? [];
  cases = caseRecords.filter(item => item.status === 'ready-for-dispatch');
  trays = trayResult.data ?? [];
  dispatches = dispatchResult.data ?? [];
  items = itemResult.data ?? [];
  routeAssignedCaseIds = new Set((routeAssignmentsResult.data ?? []).map(item => item.case_id));
  scheduledCases = scheduledResult.data ?? [];
  dailyCapacity = settingsResult.data?.daily_dispatch_capacity != null ? Number(settingsResult.data.daily_dispatch_capacity) : null;
  if (!selectedDate) selectedDate = cases.find(item => item.delivery_date)?.delivery_date || new Date().toISOString().slice(0, 10);
}

function activeDispatchCaseIds() {
  const openDispatchIds = new Set(dispatches.filter(dispatch => ['preparing','dispatched','in-transit','delivery-failed'].includes(dispatch.status)).map(dispatch => dispatch.id));
  return new Set(items.filter(item => openDispatchIds.has(item.dispatch_id) || ['planned','handed-over'].includes(item.outcome)).map(item => item.case_id));
}

function renderReadyCases(trayId = selectedTrayId) {
  const activeIds = activeDispatchCaseIds();
  const rows = cases.filter(item => item.delivery_date === selectedDate && !activeIds.has(item.id));
  const selectedTray = trays.find(tray => tray.id === trayId);
  const eligibleRows = rows.filter(item => !item.tray_id || item.tray_id === trayId);
  const caseChoices = eligibleRows.map(item => {
    const preassigned = item.tray_id === trayId && Boolean(trayId);
    return `<label class="dispatch-case-choice"><input type="checkbox" name="case_ids" value="${escape(item.id)}" ${preassigned ? 'checked' : ''}/><span><b>${escape(item.patient_identifier || item.doctor_name || 'Case')}</b><small>${escape(item.doctor_name)} · ${(item.case_stages || []).map(stage => escape(stage.case_type)).join(', ')} · ${preassigned ? 'Preassigned to this tray' : 'Not yet assigned to a tray'}</small></span><time>${dateLabel(item.delivery_date)}</time></label>`;
  }).join('');
  const note = selectedTray
    ? `Cases already assigned to ${escape(selectedTray.tray_code)} are selected for you. You can also include unassigned cases for ${dateLabel(selectedDate)}.`
    : `Choose a tray to see the ready cases scheduled for ${dateLabel(selectedDate)}.`;
  return `<p class="dispatch-selection-hint">${note}</p>${caseChoices || `<p class="empty-row">${selectedTray ? `No ready cases for ${escape(selectedTray.tray_code)} on this date. Assign a tray on the case first, or choose another date.` : 'No completed cases are scheduled for this date.'}</p>`}`;
}

function activeDispatchTrayIds() {
  return new Set(dispatches.filter(dispatch => ['preparing','dispatched','in-transit','delivery-failed'].includes(dispatch.status)).map(dispatch => dispatch.tray_id).filter(Boolean));
}

function renderTrayInventoryBody() {
  const openTrayIds = activeDispatchTrayIds();
  const trayRows = trays.map(tray => {
    const assigned = caseRecords.filter(item => item.tray_id === tray.id && ['in-queue','received','in-production','quality-check','ready-for-dispatch'].includes(item.status)).length;
    const open = openTrayIds.has(tray.id);
    const status = !tray.active ? 'Inactive' : open ? 'On dispatch' : assigned ? `${assigned}/30 cases assigned` : 'Available';
    return `<div><span>${escape(tray.tray_code)} · ${status}</span>${tray.active ? `<button type="button" class="btn-ghost" data-print-tray="${escape(tray.tray_code)}">Print label</button>` : ''}</div>`;
  }).join('');
  return `<p class="dispatch-selection-hint">Check tray availability, print labels, or add a physical tray. You usually will not need to manage this list during a dispatch.</p><form id="tray-register-form"><label class="field"><span>Add a physical tray barcode</span><input name="tray_code" required pattern="TRAY-[A-Z0-9]{4,12}" placeholder="TRAY-0021" maxlength="17"/><small>Most work uses the numbered default tray pool.</small></label><button class="btn-ghost" type="submit">Register tray</button></form><div id="tray-label"></div><div class="registered-tray-list">${trayRows || '<p class="empty-row">No trays registered yet.</p>'}</div>`;
}

function renderRuns(statuses = ['preparing']) {
  const matchingDispatches = dispatches.filter(dispatch => statuses.includes(dispatch.status));
  return matchingDispatches.map(dispatch => {
    const tray = trays.find(item => item.id === dispatch.tray_id);
    const runItems = items.filter(item => item.dispatch_id === dispatch.id);
    const canPlanRoutes = ['admin','management','dispatcher'].includes(document.body.dataset.role);
    const needsAssignment = canPlanRoutes && runItems.some(item => !routeAssignedCaseIds.has(item.case_id));
    const actions = dispatch.status === 'preparing'
      ? `<button class="btn-primary" data-handover="${escape(dispatch.id)}" ${needsAssignment ? 'disabled title="Assign every case to an agent in Step 2 first."' : ''}>Mark tray dispatched</button>`
      : ['dispatched','in-transit'].includes(dispatch.status)
        ? `<button class="btn-ghost" data-delivered="${escape(dispatch.id)}">Confirm delivered</button>`
        : `<small>${dispatch.dispatched_at ? `Handed over ${new Date(dispatch.dispatched_at).toLocaleString('en-IN')}` : ''}</small>`;
    return `<article class="dispatch-run-card"><header><div><span class="badge badge-primary">${escape(dispatch.status)}</span><h3>${escape(dateLabel(dispatch.delivery_date))} · ${escape(dispatch.destination)}</h3><p>${escape(tray?.tray_code || dispatch.dispatch_ref)} · ${runItems.length}/30 slots · ${escape(dispatch.method)}${dispatch.courier_name ? ` · ${escape(dispatch.courier_name)}` : ''}</p>${needsAssignment ? '<small class="dispatch-handover-hint">Assign every case to an agent in Step 2 before handover.</small>' : ''}</div>${actions}</header><div class="dispatch-slot-grid">${runItems.sort((a,b)=>a.tray_slot-b.tray_slot).map(item=>{const record=caseRecords.find(row=>row.id===item.case_id);return `<span><b>${String(item.tray_slot || '—').padStart(2,'0')}</b>${escape(record?.patient_identifier || record?.doctor_name || 'Case')}</span>`}).join('')}</div></article>`;
  }).join('') || '<p class="empty-row">No prepared tray is waiting for handover.</p>';
}

function renderDispatchBuilder(readyDates, blockNewDispatch = false) {
  const usableTrays = trays.filter(tray => tray.active && !activeDispatchTrayIds().has(tray.id));
  const activeIds = activeDispatchCaseIds();
  const readyCount = cases.filter(item => item.delivery_date === selectedDate && !activeIds.has(item.id)).length;
  const eligibleCount = cases.filter(item => item.delivery_date === selectedDate && !activeIds.has(item.id) && (!item.tray_id || item.tray_id === selectedTrayId)).length;
  return `<section class="dispatch-builder-primary"><header><div><h2>Prepare a tray for dispatch</h2><p>Cases assigned to the selected tray are preselected. Create the dispatch, then assign each clinic stop to an agent.</p><small>A tray holds up to 30 numbered case positions.</small></div><span class="dispatch-ready-count">${readyCount} ready</span></header>
    ${blockNewDispatch ? '<p class="dispatch-selection-hint">Finish assigning and handing over the prepared tray below before starting another dispatch.</p>' : ''}
    <form id="dispatch-create-form"><div class="form-grid"><label class="field"><span>Tray</span><select name="tray_code" id="dispatch-tray" required ${usableTrays.length && !blockNewDispatch ? '' : 'disabled'}>${usableTrays.map(tray => `<option value="${escape(tray.tray_code)}" ${tray.id === selectedTrayId ? 'selected' : ''}>${escape(tray.tray_code)}</option>`).join('') || '<option value="">No available trays</option>'}</select></label><label class="field"><span>Dispatch date</span><select name="delivery_date" id="dispatch-date" required>${readyDates.map(date => `<option value="${escape(date)}" ${date === selectedDate ? 'selected' : ''}>${dateLabel(date)}</option>`).join('') || `<option value="${escape(selectedDate)}">${dateLabel(selectedDate)}</option>`}</select></label><label class="field"><span>Destination / clinic</span><input name="destination" maxlength="160" placeholder="Clinic or route destination" required/></label><label class="field"><span>Delivery method</span><input name="method" value="Delivery agent" maxlength="80" required/></label><label class="field"><span>Courier / person (optional)</span><input name="courier_name" maxlength="120"/></label></div><fieldset class="dispatch-case-fieldset"><legend>Ready cases · ${dateLabel(selectedDate)}</legend><div id="dispatch-case-options">${renderReadyCases()}</div></fieldset><button type="submit" class="btn-primary" ${blockNewDispatch || !usableTrays.length || !eligibleCount ? 'disabled' : ''}>Create dispatch and pack tray</button><p class="auth-msg" id="dispatch-message"></p></form>
  </section>`;
}

export async function renderDispatch() {
  await loadDispatchData();
  const role = document.body.dataset.role;
  const canRegister = ['admin','management','reception','dispatcher'].includes(role);
  const canPlanRoutes = ['admin','management','dispatcher'].includes(role);
  const readyDates = [...new Set(cases.map(item => item.delivery_date).filter(Boolean))].sort();
  const pendingDispatchDate = dispatches.find(dispatch => dispatch.status === 'preparing')?.delivery_date;
  if (!selectedDate) selectedDate = pendingDispatchDate || readyDates[0] || new Date().toLocaleDateString('en-CA');
  else if (readyDates.length && !readyDates.includes(selectedDate)) selectedDate = pendingDispatchDate || readyDates[0];
  const usableTrays = trays.filter(tray => tray.active && !activeDispatchTrayIds().has(tray.id));
  if (!usableTrays.some(tray => tray.id === selectedTrayId)) {
    selectedTrayId = cases.find(item => item.delivery_date === selectedDate && item.tray_id && usableTrays.some(tray => tray.id === item.tray_id))?.tray_id || usableTrays[0]?.id || '';
  }
  setDeliveryPlanningDate(selectedDate);
  const preparingRuns = dispatches.filter(dispatch => dispatch.status === 'preparing');
  const allPreparedCasesAssigned = preparingRuns.length > 0 && preparingRuns.every(dispatch => {
    const runItems = items.filter(item => item.dispatch_id === dispatch.id);
    return runItems.length > 0 && runItems.every(item => routeAssignedCaseIds.has(item.case_id));
  });
  const deliveryPlanner = canPlanRoutes ? await renderDeliveryPlanner() : '';
  const historyStatuses = ['dispatched','in-transit','delivered','delivery-failed','returned'];
  const historyCount = dispatches.filter(dispatch => historyStatuses.includes(dispatch.status)).length;
  return `<section class="dispatch-page"><header class="ops-page-heading"><div><h1>Dispatch</h1><p>Complete one step at a time. The dispatch date below also controls the agent route date.</p></div></header>
    ${canRegister ? `<details class="dispatch-wizard-step" data-wizard-step="1" ${preparingRuns.length ? '' : 'open'}><summary><span><b>STEP 1</b> · Prepare a tray</span><small>${preparingRuns.length ? 'Finish the prepared dispatch first' : `${dateLabel(selectedDate)} · ${cases.filter(item => item.delivery_date === selectedDate && !activeDispatchCaseIds().has(item.id)).length} ready cases`}</small></summary><div class="dispatch-wizard-body">${renderDispatchBuilder(readyDates, preparingRuns.length > 0)}</div></details>` : ''}
    ${canPlanRoutes ? `<details class="dispatch-wizard-step" data-wizard-step="2" ${preparingRuns.length && !allPreparedCasesAssigned ? 'open' : ''}><summary><span><b>STEP 2</b> · Assign to an agent</span><small>${preparingRuns.length ? `${dateLabel(selectedDate)} · ${allPreparedCasesAssigned ? 'Assignments saved' : 'Assignment required'}` : 'Create a dispatch first'}</small></summary><div class="dispatch-wizard-body">${deliveryPlanner}</div></details>` : ''}
    ${canRegister ? `<details class="dispatch-wizard-step" data-wizard-step="3" ${preparingRuns.length && allPreparedCasesAssigned ? 'open' : ''}><summary><span><b>STEP 3</b> · Hand over trays</span><small>${preparingRuns.length ? (allPreparedCasesAssigned ? 'Ready for handover' : 'Waiting for agent assignment') : 'No tray ready for handover'}</small></summary><div class="dispatch-wizard-body"><p class="dispatch-selection-hint">${preparingRuns.length ? (allPreparedCasesAssigned ? 'All cases have a saved agent route. Mark the tray dispatched when the physical handover is complete.' : 'Assign each clinic group to an agent and save the assignment in Step 2 first.') : 'A prepared tray will appear here after its route has been saved.'}</p><div class="dispatch-run-list">${renderRuns(['preparing'])}</div></div></details>` : ''}
    <details class="dispatch-tray-register dispatch-tray-pool"><summary>Tray pool <span>${trays.filter(tray => tray.active && !activeDispatchTrayIds().has(tray.id)).length} available of ${trays.length}</span></summary><div class="dispatch-wizard-body">${renderTrayInventoryBody()}</div></details>
    <details class="dispatch-tray-register dispatch-tray-history"><summary>Dispatch history <span>${historyCount} record${historyCount === 1 ? '' : 's'}</span></summary><div class="dispatch-wizard-body"><div class="dispatch-run-list">${historyCount ? renderRuns(historyStatuses) : '<p class="empty-row">No handed-over dispatches yet.</p>'}</div></div></details>
  </section>`;
}

export function wireDispatch() {
  const root = document.getElementById('app');
  if (!root || root.dataset.dispatchWired) return;
  root.dataset.dispatchWired = 'true';
  wireDeliveryPlanner();
  root.addEventListener('carnix:delivery-plan-saved', async () => {
    await refreshDispatchView('active');
  });
  root.addEventListener('change', async event => {
    if (event.target.id === 'dispatch-date') {
      const nextDate = event.target.value;
      if (!changeDeliveryPlanningDate(nextDate)) { event.target.value = selectedDate; return; }
      selectedDate = nextDate;
      root.innerHTML = await renderDispatch();
      return;
    }
    if (event.target.id === 'dispatch-tray') selectedTrayId = trays.find(tray => tray.tray_code === event.target.value)?.id || '';
    else return;
    const panel = root.querySelector('#dispatch-case-options');
    if (panel) panel.innerHTML = renderReadyCases(selectedTrayId);
    const legend = root.querySelector('.dispatch-case-fieldset legend');
    if (legend) legend.textContent = `Ready cases · ${dateLabel(selectedDate)}`;
    const activeIds = activeDispatchCaseIds();
    const eligibleCount = cases.filter(item => item.delivery_date === selectedDate && !activeIds.has(item.id) && (!item.tray_id || item.tray_id === selectedTrayId)).length;
    const canUseTray = trays.some(tray => tray.active && !activeDispatchTrayIds().has(tray.id));
    const submit = root.querySelector('#dispatch-create-form button[type="submit"]');
    if (submit) submit.disabled = !canUseTray || !eligibleCount;
    const count = root.querySelector('.dispatch-ready-count');
    if (count) count.textContent = `${cases.filter(item => item.delivery_date === selectedDate && !activeIds.has(item.id)).length} ready on ${dateLabel(selectedDate)}`;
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
    selectedDate = data.get('delivery_date');
    setDeliveryPlanningDate(selectedDate);
    notify('Dispatch created and tray packed. Assign the clinic group in Step 2 below before marking handover.');
    await refreshDispatchView('active');
  });
  root.addEventListener('click', async event => {
    const handover = event.target.closest('[data-handover]');
    if (handover) {
      handover.disabled = true;
      const { error } = await supabase.rpc('update_dispatch_workflow', { p_dispatch_id: handover.dataset.handover, p_status: 'dispatched', p_tracking_reference: null, p_delivery_note: null });
      if (error) { handover.disabled = false; notify(error.message, { type: 'error' }); return; }
      notify('Tray marked as dispatched');
      await refreshDispatchView('active');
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
