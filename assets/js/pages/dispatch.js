import { supabase } from '../supabase.js?v=20261212-ui';
import { barcode39Svg } from '../barcode39.js?v=20261213-trays';
import { notify } from '../ui-feedback.js?v=20261220-onyx-dismiss';
import { wireDelayedTooltips } from '../delayed-tooltips.js?v=20261212-delayed-tooltips';
import { changeDeliveryPlanningDate, renderDeliveryPlanner, setDeliveryPlanningDate, wireDeliveryPlanner } from './delivery-planning.js?v=20261220-dispatch-cleanup';

let cases = [];
let caseRecords = [];
let trays = [];
let dispatches = [];
let items = [];
let routeAssignedCaseIds = new Set();
let routeAssignments = [];
let scheduledCases = [];
let dailyCapacity = null;
let selectedDate = '';
let batchSubmissionPending = false;

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const dateLabel = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';
const codeLabel = code => `<span class="tray-barcode">${barcode39Svg(code)}</span>`;

async function refreshDispatchView(focusStep = null) {
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = await renderDispatch();
  if (focusStep) {
    const stepNumber = focusStep === 'active' ? '2' : String(focusStep);
    const step = root.querySelector(`[data-wizard-step="${stepNumber}"]`);
    if (step) requestAnimationFrame(() => step.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
}

async function loadDispatchData() {
  const canPlanRoutes = ['admin','management','reception','dispatcher'].includes(document.body.dataset.role);
  const routeAssignmentsRequest = canPlanRoutes
    ? supabase.from('delivery_stop_cases')
      .select('case_id,delivery_stops!inner(delivery_runs!inner(delivery_date,status))').limit(5000)
    : Promise.resolve({ data: [], error: null });
  const [caseResult, trayResult, dispatchResult, itemResult, scheduledResult, settingsResult, routeAssignmentsResult] = await Promise.all([
    supabase.from('cases').select('id,doctor_name,patient_identifier,delivery_date,status,tray_id,case_stages(case_type)').order('delivery_date').limit(5000),
    supabase.from('dispatch_trays').select('id,tray_code,day_of_month,active,created_at').order('tray_code'),
    supabase.from('dispatches').select('id,dispatch_ref,batch_id,dispatch_batches(batch_ref),tray_id,delivery_date,destination,method,courier_name,status,dispatched_at').order('created_at', { ascending: false }).limit(150),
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
  routeAssignments = (routeAssignmentsResult.data ?? []).map(row => {
    const stop = Array.isArray(row.delivery_stops) ? row.delivery_stops[0] : row.delivery_stops;
    const run = Array.isArray(stop?.delivery_runs) ? stop.delivery_runs[0] : stop?.delivery_runs;
    return { case_id: row.case_id, delivery_date: run?.delivery_date || null, run_status: run?.status || null };
  });
  routeAssignedCaseIds = new Set(routeAssignments.map(item => item.case_id));
  scheduledCases = scheduledResult.data ?? [];
  dailyCapacity = settingsResult.data?.daily_dispatch_capacity != null ? Number(settingsResult.data.daily_dispatch_capacity) : null;
  if (!selectedDate) selectedDate = cases.find(item => item.delivery_date)?.delivery_date || new Date().toISOString().slice(0, 10);
}

function activeDispatchCaseIds() {
  const openDispatchIds = new Set(dispatches.filter(dispatch => ['preparing','dispatched','in-transit','delivery-failed'].includes(dispatch.status)).map(dispatch => dispatch.id));
  return new Set(items.filter(item => openDispatchIds.has(item.dispatch_id) || ['planned','handed-over'].includes(item.outcome)).map(item => item.case_id));
}

function eligibleReadyCases() {
  const activeIds = activeDispatchCaseIds();
  return cases.filter(item => item.delivery_date === selectedDate && !activeIds.has(item.id) && !routeAssignedCaseIds.has(item.id));
}

function renderReadyCases() {
  const usableTrays = trays.filter(tray => tray.active && !activeDispatchTrayIds().has(tray.id));
  const rows = eligibleReadyCases();
  return rows.map(item => {
    const assignedTray = trays.find(tray => tray.id === item.tray_id);
    // A case's original tray may still be out on another run. Let staff pack it
    // into any free physical tray; the batch RPC safely updates the assignment.
    const deliveryDay = item.delivery_date ? Number(item.delivery_date.slice(8,10)) : null;
    const options = deliveryDay ? usableTrays.filter(tray => Number(tray.day_of_month) === deliveryDay) : usableTrays;
    const selectedTray = options.find(tray => tray.id === item.tray_id) || options[0];
    const traySelect = options.length
      ? `<select data-case-tray="${escape(item.id)}" aria-label="Tray for ${escape(item.patient_identifier || 'case')}" data-tooltip="Choose a free physical tray for this case.">${options.map(tray => `<option value="${escape(tray.tray_code)}" ${tray.id === selectedTray?.id ? 'selected' : ''}>${escape(tray.tray_code)}</option>`).join('')}</select>${assignedTray && assignedTray.id !== selectedTray?.id ? `<small class="dispatch-case-reassign-note">${escape(assignedTray.tray_code)} is on another run; this case will use ${escape(selectedTray?.tray_code || '')}.</small>` : ''}`
      : `<small class="dispatch-case-unavailable">${assignedTray ? `${escape(assignedTray.tray_code)} unavailable` : 'No tray available'}</small>`;
    const disabled = options.length ? '' : 'disabled';
    return `<label class="dispatch-case-choice" data-dispatch-case-row data-case-search-text="${escape(`${item.patient_identifier || ''} ${item.doctor_name || ''} ${(item.case_stages || []).map(stage => stage.case_type).join(' ')}`.toLowerCase())}" data-tooltip="Select this QC-passed case for today's dispatch batch."><input type="checkbox" name="case_ids" value="${escape(item.id)}" ${disabled}/><span><b>${escape(item.patient_identifier || item.doctor_name || 'Case')}</b><small>${escape(item.doctor_name || 'Clinic not specified')} · ${(item.case_stages || []).map(stage => escape(stage.case_type)).join(', ')}${assignedTray ? ` · Assigned ${escape(assignedTray.tray_code)}` : ''}</small></span><time>${dateLabel(item.delivery_date)}</time>${traySelect}</label>`;
  }).join('');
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
    return `<div><span>${escape(tray.tray_code)} · day ${tray.day_of_month || 'not set'} · ${status}</span>${tray.active ? `<button type="button" class="btn-ghost" data-print-tray="${escape(tray.tray_code)}" data-tooltip="Open a printer-friendly barcode label for this tray.">Print label</button>` : ''}</div>`;
  }).join('');
  return `<p class="dispatch-selection-hint">Trays are reusable and carry a permanent day-of-month sticker. Add another tray with the same day when one fills up.</p><form id="tray-register-form"><label class="field"><span>Physical tray ID</span><input name="tray_code" required pattern="TRAY-[A-Z0-9]{4,12}" placeholder="TRAY-0021" maxlength="17"/></label><label class="field"><span>Permanent sticker day</span><select name="day_of_month" required><option value="">Choose day 1–31</option>${Array.from({length:31},(_,i)=>`<option value="${i+1}">${i+1}</option>`).join('')}</select></label><button class="btn-ghost" type="submit" data-tooltip="Add a reusable day-labeled physical tray.">Register tray</button></form><div id="tray-label"></div><div class="registered-tray-list">${trayRows || '<p class="empty-row">No trays registered yet.</p>'}</div>`;
}

function renderRuns(statuses = ['preparing']) {
  const matchingDispatches = dispatches.filter(dispatch => statuses.includes(dispatch.status));
  const renderCard = dispatch => {
    const tray = trays.find(item => item.id === dispatch.tray_id);
    const runItems = items.filter(item => item.dispatch_id === dispatch.id);
    const canPlanRoutes = ['admin','management','reception','dispatcher'].includes(document.body.dataset.role);
    const needsAssignment = canPlanRoutes && runItems.some(item => !routeAssignedCaseIds.has(item.case_id));
    const actions = dispatch.status === 'preparing'
      ? `<button class="btn-primary" data-handover="${escape(dispatch.id)}" data-tooltip="Record that this prepared tray has physically left the lab." ${needsAssignment ? 'disabled title="Assign every case to an agent in Step 2 first."' : ''}>Mark tray dispatched</button>`
      : ['dispatched','in-transit'].includes(dispatch.status)
        ? `<button class="btn-ghost" data-delivered="${escape(dispatch.id)}" data-tooltip="Record that this tray has been delivered to its destination.">Confirm delivered</button>`
        : `<small>${dispatch.dispatched_at ? `Handed over ${new Date(dispatch.dispatched_at).toLocaleString('en-IN')}` : ''}</small>`;
    return `<article class="dispatch-run-card"><header><div><span class="badge badge-primary">${escape(dispatch.status)}</span><h3>${escape(tray?.tray_code || dispatch.dispatch_ref)}</h3><p>${runItems.length} case${runItems.length === 1 ? '' : 's'} · ${runItems.length}/30 tray positions</p>${needsAssignment ? '<small class="dispatch-handover-hint">Assign every case to an agent in Step 2 before handover.</small>' : ''}</div>${actions}</header><div class="dispatch-slot-grid">${runItems.sort((a,b)=>a.tray_slot-b.tray_slot).map(item=>{const record=caseRecords.find(row=>row.id===item.case_id);return `<span><b>${String(item.tray_slot || '—').padStart(2,'0')}</b>${escape(record?.patient_identifier || record?.doctor_name || 'Case')}</span>`}).join('')}</div></article>`;
  };
  const groups = new Map();
  for (const dispatch of matchingDispatches) {
    const key = dispatch.batch_id || `legacy:${dispatch.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(dispatch);
  }
  return [...groups.values()].map(group => {
    const batch = group[0].dispatch_batches?.batch_ref;
    return `<section class="dispatch-batch-group"><header><div><span class="badge badge-primary">${batch ? 'Dispatch batch' : 'Dispatch'}</span><h3>${escape(batch || group[0].dispatch_ref)}</h3><p>${group.length} tray${group.length === 1 ? '' : 's'} · ${escape(dateLabel(group[0].delivery_date))}</p></div></header><div class="dispatch-batch-trays">${group.map(renderCard).join('')}</div></section>`;
  }).join('') || '<p class="empty-row">No prepared tray is waiting for handover.</p>';
}

function updateBatchSelectionSummary(root) {
  const eligible = [...root.querySelectorAll('input[name="case_ids"]:not(:disabled)')];
  const selected = [...root.querySelectorAll('input[name="case_ids"]:checked')];
  const selectAll = root.querySelector('#dispatch-select-all');
  if (selectAll) {
    selectAll.checked = eligible.length > 0 && selected.length === eligible.length;
    selectAll.indeterminate = selected.length > 0 && selected.length < eligible.length;
  }
  const counts = new Map();
  for (const checkbox of selected) {
    const tray = checkbox.closest('[data-dispatch-case-row]')?.querySelector('[data-case-tray]')?.value;
    if (tray) counts.set(tray, (counts.get(tray) || 0) + 1);
  }
  const description = [...counts].map(([tray, count]) => `${tray}: ${count}/30`).join(' · ');
  const missingTray = selected.some(box => !box.closest('[data-dispatch-case-row]')?.querySelector('[data-case-tray]')?.value);
  const exceedsTrayCapacity = [...counts.values()].some(count => count > 30);
  const summary = root.querySelector('#dispatch-selection-summary');
  if (summary) summary.textContent = selected.length
    ? `${selected.length} case${selected.length === 1 ? '' : 's'} selected${description ? ` · ${description}` : ''}.${missingTray ? ' Choose a tray for every selected case.' : ''}${exceedsTrayCapacity ? ' A tray can hold no more than 30 cases.' : ''}`
    : 'Select cases to include. A free tray is preselected for each; you can change it before packing.';
  root.querySelectorAll('[data-case-tray]').forEach(select => {
    const checkbox = select.closest('[data-dispatch-case-row]')?.querySelector('input[name="case_ids"]');
    const count = counts.get(select.value) || 0;
    const overCapacity = Boolean(checkbox?.checked && count > 30);
    select.dataset.capacityWarning = overCapacity ? 'true' : 'false';
    if (checkbox?.checked) select.setAttribute('aria-invalid', overCapacity ? 'true' : 'false');
    else select.removeAttribute('aria-invalid');
  });
  const submit = root.querySelector('#dispatch-create-form button[type="submit"]');
  if (submit && !batchSubmissionPending) submit.disabled = !selected.length || missingTray || exceedsTrayCapacity;
}

function renderDispatchBuilder(readyDates, blockNewDispatch = false) {
  const usableTrays = trays.filter(tray => tray.active && !activeDispatchTrayIds().has(tray.id));
  const eligibleCases = eligibleReadyCases();
  return `<section class="dispatch-builder-primary"><header><div><p>Choose a delivery date first; only QC-passed cases scheduled for that date are listed. Assigned trays are kept when available, otherwise a free tray is preselected.</p><small>Each tray holds up to 30 numbered case positions.</small></div><span class="dispatch-ready-count">${eligibleCases.length} ready</span></header>
    ${blockNewDispatch ? '<p class="dispatch-selection-hint">Finish assigning and handing over the prepared batch below before starting another dispatch.</p>' : ''}
    ${!usableTrays.length ? '<p class="dispatch-tray-blocked-note">All physical trays are currently on an open dispatch. Return a tray or register another in the Tray pool before packing more cases. <button type="button" class="btn-ghost" data-open-tray-pool>Open Tray pool</button></p>' : ''}
    <form id="dispatch-create-form"><label class="field dispatch-date-field"><span>Dispatch date</span><select name="delivery_date" id="dispatch-date" required data-tooltip="Sets the service date for the cases and agent run.">${readyDates.map(date => `<option value="${escape(date)}" ${date === selectedDate ? 'selected' : ''}>${dateLabel(date)}</option>`).join('') || `<option value="${escape(selectedDate)}">${dateLabel(selectedDate)}</option>`}</select></label>
      <fieldset class="dispatch-case-fieldset"><legend>Ready cases · ${eligibleCases.length}</legend><div class="dispatch-case-select-all"><label><input type="checkbox" id="dispatch-select-all" data-tooltip="Select every available QC-passed case in this list."><span>Select all eligible cases</span></label><small>Uncheck individual cases that are not going today.</small></div><label class="field dispatch-case-search"><span>Find a case or clinic</span><input type="search" id="dispatch-case-search" placeholder="Search patient ID, clinic, or case type" autocomplete="off" data-tooltip="Filter the ready case list by clinic, patient reference, or work type."/></label><div id="dispatch-case-options">${renderReadyCases() || '<p class="empty-row">No eligible ready cases are available.</p>'}</div></fieldset>
      <p class="dispatch-selection-hint" id="dispatch-selection-summary" aria-live="polite">Select cases that are going today and assign a tray for each selected case.</p><button type="submit" class="btn-primary" data-tooltip="Create a clean case list and move it forward to agent assignment." disabled>Create case list &amp; continue</button><p class="auth-msg" id="dispatch-message"></p></form>
  </section>`;
}

export async function renderDispatch() {
  await loadDispatchData();
  const role = document.body.dataset.role;
  const canRegister = ['admin','management','reception','dispatcher'].includes(role);
  const canPlanRoutes = ['admin','management','reception','dispatcher'].includes(role);
  const readyDates = [...new Set(cases.map(item => item.delivery_date).filter(Boolean))].sort();
  const pendingDispatchDate = dispatches.find(dispatch => dispatch.status === 'preparing')?.delivery_date;
  // A prepared tray batch owns the dispatch date. A previously selected date
  // (or today's ready cases) must not make the planner query routes for another day.
  if (pendingDispatchDate) selectedDate = pendingDispatchDate;
  else if (!selectedDate || (readyDates.length && !readyDates.includes(selectedDate))) {
    selectedDate = readyDates[0] || new Date().toLocaleDateString('en-CA');
  }
  setDeliveryPlanningDate(selectedDate);
  const preparingRuns = dispatches.filter(dispatch => dispatch.status === 'preparing');
  const hasPreparedBatch = preparingRuns.length > 0;
  const activeRouteCaseIds = new Set(routeAssignments
    .filter(route => route.delivery_date === selectedDate && ['assigned','in-progress'].includes(route.run_status))
    .map(route => route.case_id));
  const preparedItems = items.filter(item => preparingRuns.some(run => run.id === item.dispatch_id));
  const allPreparedCasesAssigned = hasPreparedBatch && preparedItems.length > 0
    && preparingRuns.every(dispatch => {
      const runItems = items.filter(item => item.dispatch_id === dispatch.id);
      return runItems.length > 0 && runItems.every(item => activeRouteCaseIds.has(item.case_id));
    });
  const routeConflictCount = preparedItems.filter(item => routeAssignedCaseIds.has(item.case_id)
    && !activeRouteCaseIds.has(item.case_id)).length;
  const deliveryPlanner = canPlanRoutes && hasPreparedBatch
    ? await renderDeliveryPlanner({ savedOnly: allPreparedCasesAssigned })
    : '';
  const historyStatuses = ['dispatched','in-transit','delivered','delivery-failed','returned'];
  const historyCount = dispatches.filter(dispatch => historyStatuses.includes(dispatch.status)).length;
  const readyCount = eligibleReadyCases().length;
  const batchCaseCount = items.filter(item => preparingRuns.some(run => run.id === item.dispatch_id)).length;
  const handoverStepNumber = canPlanRoutes ? '03' : '02';
  const flow = [
    { number: '01', label: 'Select cases', detail: 'Choose cases and trays', state: hasPreparedBatch ? 'is-complete' : 'is-current' },
    ...(canPlanRoutes ? [{ number: '02', label: 'Assign agent', detail: 'Build the delivery route', state: hasPreparedBatch ? (allPreparedCasesAssigned ? 'is-complete' : 'is-current') : 'is-upcoming' }] : []),
    { number: handoverStepNumber, label: 'Hand over', detail: 'Record each tray leaving', state: hasPreparedBatch ? (allPreparedCasesAssigned ? 'is-current' : 'is-upcoming') : 'is-upcoming' },
  ];
  return `<section class="dispatch-page"><header class="ops-page-heading"><div><h1>Dispatch</h1><p>Prepare cases, build the agent route, and record each handover in one clear flow.</p></div><span class="dispatch-board-date">${dateLabel(selectedDate)}</span></header>
    <ol class="dispatch-flow-track" aria-label="Dispatch progress">${flow.map((step, index) => `<li class="dispatch-flow-step ${step.state}"><span class="dispatch-flow-number">${step.state === 'is-complete' ? '✓' : step.number}</span><span><b>${step.label}</b><small>${step.detail}</small></span>${index < flow.length - 1 ? '<span class="dispatch-flow-connector" aria-hidden="true"></span>' : ''}</li>`).join('')}</ol>
    <div class="dispatch-task-board" aria-label="Dispatch workflow">
      ${canRegister ? `<section class="dispatch-wizard-step dispatch-build-stage ${hasPreparedBatch ? 'is-complete' : 'is-current'}" data-wizard-step="1" aria-labelledby="dispatch-step-1-title"><header class="dispatch-task-heading"><span class="dispatch-task-number">01</span><div><h2 id="dispatch-step-1-title">Prepare the delivery</h2><p>${hasPreparedBatch ? `${batchCaseCount} case${batchCaseCount === 1 ? '' : 's'} · ${preparingRuns.length} tray${preparingRuns.length === 1 ? '' : 's'}` : `${readyCount} QC-passed cases ready to select`}</p></div><span class="dispatch-task-state ${hasPreparedBatch ? 'is-complete' : ''}">${hasPreparedBatch ? 'Batch ready' : 'Start here'}</span></header><div class="dispatch-wizard-body">
        ${hasPreparedBatch ? `<div class="dispatch-prepared-summary"><span class="dispatch-prepared-check" aria-hidden="true">✓</span><div><b>Case batch prepared</b><small>${batchCaseCount} case${batchCaseCount === 1 ? '' : 's'} · ${preparingRuns.length} tray${preparingRuns.length === 1 ? '' : 's'} · ${dateLabel(preparingRuns[0]?.delivery_date || selectedDate)}</small></div><span>${escape(preparingRuns[0]?.dispatch_batches?.batch_ref || 'Ready for routing')}</span></div>` : renderDispatchBuilder(readyDates)}
        ${canPlanRoutes ? `<section class="dispatch-route-stage ${allPreparedCasesAssigned ? 'is-complete' : hasPreparedBatch ? 'is-current' : 'is-upcoming'}" data-wizard-step="2" aria-labelledby="dispatch-step-2-title"><header class="dispatch-substep-heading"><span class="dispatch-substep-number">02</span><div><h3 id="dispatch-step-2-title">Assign an agent and build the route</h3><p>${hasPreparedBatch ? (allPreparedCasesAssigned ? 'Active route saved · ready for tray handover' : routeConflictCount ? 'Existing route assignments need review before handover.' : 'Add clinics directly; use checkboxes for a bulk add.') : 'Next: assign the prepared clinic groups to a delivery agent.'}</p></div><span class="dispatch-task-state ${allPreparedCasesAssigned ? 'is-complete' : hasPreparedBatch ? 'is-pending' : ''}">${allPreparedCasesAssigned ? 'Route ready' : routeConflictCount ? 'Review routes' : hasPreparedBatch ? 'Your next task' : 'After batch'}</span></header>${routeConflictCount ? `<p class="auth-msg error dispatch-route-conflict" role="alert">${routeConflictCount} prepared case${routeConflictCount === 1 ? ' is' : 's are'} linked to a route that is already completed or for another date. Review the route history before handing over this tray; the app will not mark it ready automatically.</p>` : ''}${hasPreparedBatch ? deliveryPlanner : '<div class="dispatch-next-step-note"><span aria-hidden="true">02</span><div><b>Agent routing opens after the batch is prepared</b><small>Your case and tray selections will remain together here, then clinic groups can be added directly to the selected agent’s route.</small></div></div>'}</section>` : ''}
      </div></section>` : ''}
      ${canRegister && allPreparedCasesAssigned ? `<section class="dispatch-wizard-step dispatch-handover-stage is-current" data-wizard-step="3" aria-labelledby="dispatch-step-3-title"><header class="dispatch-task-heading"><span class="dispatch-task-number">${handoverStepNumber}</span><div><h2 id="dispatch-step-3-title">Hand over trays</h2><p>Confirm each tray as it physically leaves the lab.</p></div><span class="dispatch-task-state is-current">Ready to leave</span></header><div class="dispatch-wizard-body"><div class="dispatch-run-list">${renderRuns(['preparing'])}</div></div></section>` : canRegister && hasPreparedBatch ? `<aside class="dispatch-upcoming-card"><span>${handoverStepNumber}</span><div><b>Hand over trays</b><small>Available after the agent route is saved.</small></div></aside>` : ''}
    </div>
    <details class="dispatch-tray-register dispatch-tray-pool"><summary>Tray pool <span>${trays.filter(tray => tray.active && !activeDispatchTrayIds().has(tray.id)).length} available of ${trays.length}</span></summary><div class="dispatch-wizard-body">${renderTrayInventoryBody()}</div></details>
    <details class="dispatch-tray-register dispatch-tray-history"><summary>Dispatch history <span>${historyCount} record${historyCount === 1 ? '' : 's'}</span></summary><div class="dispatch-wizard-body"><div class="dispatch-run-list">${historyCount ? renderRuns(historyStatuses) : '<p class="empty-row">No handed-over dispatches yet.</p>'}</div></div></details>
  </section>`;
}

export function wireDispatch() {
  wireDelayedTooltips();
  const root = document.getElementById('app');
  if (!root || root.dataset.dispatchWired) return;
  root.dataset.dispatchWired = 'true';
  wireDeliveryPlanner();
  updateBatchSelectionSummary(root);
  root.addEventListener('carnix:delivery-plan-saved', async () => {
    await refreshDispatchView('active');
  });
  root.addEventListener('change', async event => {
    if (event.target.id === 'dispatch-select-all') {
      root.querySelectorAll('input[name="case_ids"]:not(:disabled)').forEach(checkbox => { checkbox.checked = event.target.checked; });
      updateBatchSelectionSummary(root);
      return;
    }
    if (event.target.id === 'dispatch-date') {
      const nextDate = event.target.value;
      const hasSelectedCases = root.querySelector('input[name="case_ids"]:checked');
      if (hasSelectedCases && !window.confirm('Changing the dispatch date clears the selected cases. Continue?')) {
        event.target.value = selectedDate;
        return;
      }
      if (!changeDeliveryPlanningDate(nextDate)) { event.target.value = selectedDate; return; }
      selectedDate = nextDate;
      setDeliveryPlanningDate(selectedDate);
      const dateBadge = root.querySelector('.dispatch-board-date');
      if (dateBadge) dateBadge.textContent = dateLabel(selectedDate);
      const caseOptions = root.querySelector('#dispatch-case-options');
      if (caseOptions) caseOptions.innerHTML = renderReadyCases() || '<p class="empty-row">No eligible ready cases are available for this date.</p>';
      const caseLegend = root.querySelector('.dispatch-case-fieldset legend');
      if (caseLegend) caseLegend.textContent = `Ready cases · ${eligibleReadyCases().length}`;
      const readyBadge = root.querySelector('.dispatch-ready-count');
      if (readyBadge) readyBadge.textContent = `${eligibleReadyCases().length} ready`;
      updateBatchSelectionSummary(root);
      return;
    }
    if (event.target.matches('input[name="case_ids"], [data-case-tray]')) {
      updateBatchSelectionSummary(root);
    }
  });

  root.addEventListener('input', event => {
    if (event.target.id !== 'dispatch-case-search') return;
    const query = event.target.value.trim().toLowerCase();
    root.querySelectorAll('[data-dispatch-case-row]').forEach(row => {
      row.hidden = Boolean(query) && !row.dataset.caseSearchText.includes(query);
    });
  });
  root.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id === 'tray-register-form') {
      event.preventDefault();
      const formData = new FormData(form);
      const code = formData.get('tray_code').toString().trim().toUpperCase();
      const day = Number(formData.get('day_of_month'));
      const registerButton = form.querySelector('button[type="submit"]');
      if (registerButton?.disabled) return;
      if (registerButton) registerButton.disabled = true;
      const { error } = await supabase.rpc('register_dispatch_tray', { p_tray_code: code, p_day_of_month: day });
      if (error) { if (registerButton) registerButton.disabled = false; notify(error.message, { type: 'error' }); return; }
      form.reset();
      notify('Tray registered');
      const html = await renderDispatch();
      root.innerHTML = html;
      const trayDetails = root.querySelector('.dispatch-tray-register');
      if (trayDetails) trayDetails.open = true;
      document.getElementById('tray-label').innerHTML = `<div class="tray-label-preview"><b>DAY ${day} · ${escape(code)}</b>${codeLabel(code)}<button type="button" class="btn-ghost" data-print-tray="${escape(code)}">Print tray label</button></div>`;
      return;
    }
    if (form.id !== 'dispatch-create-form') return;
    event.preventDefault();
    if (batchSubmissionPending) return;
    const data = new FormData(form);
    const selected = [...form.querySelectorAll('input[name="case_ids"]:checked')];
    if (!selected.length) { notify('Choose at least one ready case.', { type: 'error' }); return; }
    const traysByCode = new Map();
    for (const checkbox of selected) {
      const row = checkbox.closest('[data-dispatch-case-row]');
      const trayCode = row?.querySelector('[data-case-tray]')?.value;
      if (!trayCode) { notify('Choose a tray for each selected case.', { type: 'error' }); return; }
      if (!traysByCode.has(trayCode)) traysByCode.set(trayCode, []);
      traysByCode.get(trayCode).push(checkbox.value);
    }
    const oversized = [...traysByCode].find(([, ids]) => ids.length > 30);
    if (oversized) { notify(`${oversized[0]} exceeds the 30-case tray capacity.`, { type: 'error' }); return; }
    const payload = [...traysByCode].map(([tray_code, case_ids]) => ({ tray_code, case_ids }));
    const submit = form.querySelector('button[type="submit"]');
    batchSubmissionPending = true;
    submit.disabled = true;
    let result;
    try {
      result = await supabase.rpc('create_dispatch_batch', {
        p_delivery_date: data.get('delivery_date'), p_destination: 'Lab dispatch', p_method: 'Delivery agent',
        p_courier_name: null, p_trays: payload,
      });
    } catch (error) {
      batchSubmissionPending = false;
      submit.disabled = false;
      notify(error.message || 'Dispatch could not be created. Your selections are still here.', { type: 'error' });
      return;
    }
    const { error } = result;
    if (error) { batchSubmissionPending = false; submit.disabled = false; notify(`${error.message} Your selections are still here.`, { type: 'error' }); return; }
    selectedDate = data.get('delivery_date');
    setDeliveryPlanningDate(selectedDate);
    notify(`Dispatch batch created with ${payload.length} tray${payload.length === 1 ? '' : 's'}. Assign clinic groups in Step 2 before handover.`);
    batchSubmissionPending = false;
    await refreshDispatchView('active');
  });

  root.addEventListener('click', async event => {
    const openTrayPool = event.target.closest('[data-open-tray-pool]');
    if (openTrayPool) {
      const trayPool = root.querySelector('.dispatch-tray-pool');
      if (trayPool) {
        trayPool.open = true;
        trayPool.scrollIntoView({ behavior: 'smooth', block: 'center' });
        window.setTimeout(() => trayPool.querySelector('[name="tray_code"]')?.focus(), 250);
      }
      return;
    }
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
      const day = trays.find(tray => tray.tray_code === code)?.day_of_month;
      const svg = barcode39Svg(code);
      const popup = window.open('', '_blank', 'width=420,height=260');
      if (!popup) { notify('Allow pop-ups to print this tray label.', { type: 'error' }); return; }
      popup.document.write(`<html><head><title>Day ${escape(day || '—')} · ${escape(code)}</title><style>body{font:16px Arial;text-align:center;padding:24px}h1{font-size:72px;line-height:1;margin:0 0 8px}h2{font-size:16px;margin:0 0 12px}svg{width:320px;height:auto}</style></head><body><h1>${escape(day || '—')}</h1><h2>DAY-OF-MONTH TRAY · ${escape(code)}</h2>${svg}<script>window.onload=()=>window.print()</script></body></html>`);
      popup.document.close();
    }
  });
}
