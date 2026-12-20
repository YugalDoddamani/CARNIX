import { supabase } from '../supabase.js?v=20261212-ui';
import { notify } from '../ui-feedback.js?v=20261220-onyx-dismiss';
import { wireDelayedTooltips } from '../delayed-tooltips.js?v=20261212-delayed-tooltips';

let planDate = new Date().toLocaleDateString('en-CA');
export function setDeliveryPlanningDate(value) {
  if (value) planDate = value;
}
export function changeDeliveryPlanningDate(value) {
  if (!value) return false;
  const hasDrafts = [...draftByAgent.values()].some(stops => stops.length);
  if (hasDrafts && !window.confirm('Changing the dispatch date will discard unsaved agent assignments. Continue?')) return false;
  if (hasDrafts) {
    draftByAgent.clear();
    markUnsaved(false);
  }
  planDate = value;
  selectedSources.clear();
  return true;
}
let doctors = [];
let readyCases = [];
let assignedCaseIds = new Set();
let agents = [];
let routeStops = [];
let routeTimes = new Map();
let availableDispatches = [];
let trayItems = [];
let sourceGroups = [];
let unmatchedCases = 0;
let draftByAgent = new Map();
let selectedSources = new Set();
let selectedAgentId = '';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const markUnsaved = dirty => document.getElementById('app')?.dispatchEvent(new CustomEvent('carnix:unsaved-changes', { detail: { dirty } }));
const dateLabel = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';
const dateTimeInput = value => { if (!value) return ''; const date = new Date(value); if (Number.isNaN(date.getTime())) return ''; date.setMinutes(date.getMinutes() - date.getTimezoneOffset()); return date.toISOString().slice(0, 16); };
const dateTimeISO = value => value ? new Date(value).toISOString() : null;

async function loadPlanningData() {
  const [doctorResult, caseResult, assignedResult, agentResult, routesResult, dispatchResult, trayResult] = await Promise.all([
    supabase.from('doctors').select('id,doctor_code,name,clinic_name,address,latitude,longitude').eq('active', true).order('name').limit(1500),
    supabase.from('cases').select('id,doctor_id,doctor_name,patient_identifier,delivery_date,status').eq('status', 'ready-for-dispatch').order('doctor_name').limit(3000),
    supabase.from('delivery_stop_cases').select('case_id').limit(5000),
    supabase.rpc('list_delivery_agents'),
    supabase.rpc('get_my_delivery_stops', { p_delivery_date: planDate }),
    supabase.from('dispatches').select('id,dispatch_ref,delivery_date,tray_id,status').eq('delivery_date', planDate).eq('status', 'preparing').order('created_at'),
    supabase.from('dispatch_trays').select('id,tray_code').eq('active', true).order('tray_code'),
  ]);
  const failed = [doctorResult, caseResult, assignedResult, agentResult, routesResult, dispatchResult, trayResult].find(result => result.error);
  if (failed) throw failed.error;
  doctors = doctorResult.data || [];
  readyCases = caseResult.data || [];
  assignedCaseIds = new Set((assignedResult.data || []).map(item => item.case_id));
  agents = agentResult.data || [];
  routeStops = routesResult.data || [];
  routeTimes = new Map();
  const runIds = [...new Set(routeStops.map(stop => stop.run_id).filter(Boolean))];
  if (runIds.length) {
    const { data: runs, error: runError } = await supabase.from('delivery_runs').select('id,departed_at,arrived_at').in('id', runIds);
    if (runError) throw runError;
    routeTimes = new Map((runs || []).map(run => [run.id, run]));
  }
  availableDispatches = dispatchResult.data || [];
  const dispatchIds = availableDispatches.map(dispatch => dispatch.id);
  if (dispatchIds.length) {
    const { data, error } = await supabase.from('dispatch_items').select('id,dispatch_id,case_id,tray_slot,outcome').in('dispatch_id', dispatchIds).order('tray_slot');
    if (error) throw error;
    trayItems = data || [];
  } else trayItems = [];
  const trayById = new Map((trayResult.data || []).map(tray => [tray.id, tray]));
  const caseById = new Map(readyCases.map(item => [item.id, item]));
  const reservedCaseIds = new Set(assignedCaseIds);
  for (const stops of draftByAgent.values()) for (const stop of stops) for (const id of stop.case_ids) reservedCaseIds.add(id);
  const groups = new Map();
  unmatchedCases = 0;
  for (const item of trayItems) {
    const record = caseById.get(item.case_id);
    if (!record || reservedCaseIds.has(record.id)) continue;
    const doctor = doctorForCase(record);
    if (!doctor) { unmatchedCases += 1; continue; }
    const dispatch = availableDispatches.find(row => row.id === item.dispatch_id);
    if (!dispatch) continue;
    const key = `${dispatch.id}:${doctor.id}`;
    if (!groups.has(key)) groups.set(key, { key, dispatch_id: dispatch.id, tray_code: trayById.get(dispatch.tray_id)?.tray_code || dispatch.dispatch_ref, doctor, cases: [] });
    groups.get(key).cases.push({ ...record, tray_slot: item.tray_slot });
  }
  sourceGroups = [...groups.values()].sort((a, b) => a.tray_code.localeCompare(b.tray_code) || (a.doctor.clinic_name || a.doctor.name || 'Clinic').localeCompare(b.doctor.clinic_name || b.doctor.name || 'Clinic'));
}

function doctorForCase(item) {
  const linkedDoctor = doctors.find(doctor => doctor.id === item.doctor_id);
  if (linkedDoctor || item.doctor_id) return linkedDoctor || null;
  const caseDoctorName = String(item.doctor_name || '').trim().toLowerCase();
  if (!caseDoctorName) return null;
  return doctors.find(doctor => String(doctor.name || '').trim().toLowerCase() === caseDoctorName) || null;
}

function renderSourceGroups() {
  return availableDispatches.map(dispatch => {
    const trayGroups = sourceGroups.filter(group => group.dispatch_id === dispatch.id);
    const trayCode = trayGroups[0]?.tray_code || dispatch.dispatch_ref;
    const trayCaseCount = trayGroups.reduce((count, group) => count + group.cases.length, 0);
    return `<details class="dispatch-source-tray" open>
      <summary><span class="dispatch-tray-code">${esc(trayCode)}</span><span>${trayCaseCount} case${trayCaseCount === 1 ? '' : 's'}</span></summary>
      <div class="dispatch-source-groups">${trayGroups.map(group => renderSourceGroup(group)).join('') || '<p class="dispatch-empty-note">All ready cases in this tray are already assigned.</p>'}</div>
    </details>`;
  }).join('') || '<div class="dispatch-board-empty"><b>No ready cases in prepared trays</b><p>Create a dispatch in Step 1 first. Its clinic groups will appear here.</p></div>';
}

function renderSourceGroup(group) {
  const selected = selectedSources.has(group.key);
  const casesMarkup = group.cases.map(item => `<span class="dispatch-case-tag">${esc(item.patient_identifier || `Case ${String(item.id).slice(0, 8)}`)}${item.tray_slot ? ` · position ${item.tray_slot}` : ''}</span>`).join('');
  const clinicLabel = group.doctor.clinic_name || group.doctor.name || 'Clinic';
  return `<article class="dispatch-source-doctor ${selected ? 'is-selected' : ''}" draggable="true" data-source-key="${esc(group.key)}" data-delivery-doctor="${esc(group.doctor.id)}">
    <label class="dispatch-source-select"><input type="checkbox" data-source-select="${esc(group.key)}" ${selected ? 'checked' : ''} aria-label="Select ${esc(clinicLabel)} for bulk route addition"/><span class="sr-only">Select clinic group</span></label>
    <div class="dispatch-source-doctor-main"><span class="dispatch-drag-handle" aria-hidden="true">⠿</span><span class="dispatch-source-doctor-name"><b>${esc(clinicLabel)}</b><small>${group.doctor.name ? `Dr. ${esc(group.doctor.name)} · ` : ''}${group.cases.length} case${group.cases.length === 1 ? '' : 's'}</small></span><div class="dispatch-case-tags">${casesMarkup}</div></div>
    <button type="button" class="dispatch-add-source" data-add-source="${esc(group.key)}" data-tooltip="Add ${esc(group.cases.length)} case${group.cases.length === 1 ? '' : 's'} for ${esc(clinicLabel)} directly to this agent's route.">Add to route</button>
  </article>`;
}

function routeGroups() {
  const grouped = new Map();
  for (const row of routeStops) {
    if (!grouped.has(row.run_id)) grouped.set(row.run_id, { run_id: row.run_id, agent_id: row.agent_id, status: row.run_status, stops: [] });
    grouped.get(row.run_id).stops.push(row);
  }
  return [...grouped.values()];
}

function renderSavedRoute(route) {
  const routeStatus = String(route.status || 'assigned');
  const canEditOrder = ['assigned','in-progress'].includes(routeStatus);
  const canAddPickup = canEditOrder;
  const agentName = agents.find(agent => agent.id === route.agent_id)?.name || 'Delivery agent';
  const caseCount = route.stops.reduce((count, stop) => count + (stop.delivery_status ? Number(stop.delivery_case_count) || 0 : 0), 0);
  const stops = route.stops.sort((a,b) => a.stop_order-b.stop_order).map((stop,index) => {
    const reorder = canEditOrder ? `<span class="dispatch-order-buttons"><button type="button" data-reorder="up" data-run-id="${esc(route.run_id)}" data-stop-id="${esc(stop.stop_id)}" aria-label="Move ${esc(stop.doctor_name)} up" data-tooltip="Move this stop earlier in the route." ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-reorder="down" data-run-id="${esc(route.run_id)}" data-stop-id="${esc(stop.stop_id)}" aria-label="Move ${esc(stop.doctor_name)} down" data-tooltip="Move this stop later in the route." ${index === route.stops.length-1 ? 'disabled' : ''}>↓</button></span>` : '';
    return `<li><span class="dispatch-stop-order">${String(index+1).padStart(2,'0')}</span><span class="dispatch-stop-details"><b>${esc(stop.clinic_name || stop.doctor_name)}</b><small>${esc(stop.doctor_name)}${stop.delivery_status ? ` · ${Number(stop.delivery_case_count)} delivery case${Number(stop.delivery_case_count) === 1 ? '' : 's'}` : ''}${stop.pickup_status ? ' · Pickup' : ''}</small></span>${reorder}</li>`;
  }).join('');
  const pickupAction = canAddPickup ? `<div class="dispatch-midrun-pickup"><label class="field"><span>Add a pickup to this ${routeStatus === 'in-progress' ? 'active round' : 'saved route'}</span><select data-active-pickup-select="${esc(route.run_id)}"><option value="">Choose clinic</option>${doctors.map(doctor => `<option value="${esc(doctor.id)}">${esc(doctor.clinic_name || doctor.name)}${doctor.clinic_name ? ` · ${esc(doctor.name)}` : ''}</option>`).join('')}</select></label><button type="button" class="btn-primary" data-send-active-pickup="${esc(route.run_id)}" data-tooltip="Add this clinic as a pickup stop and notify the agent already on this route.">Add pickup</button></div>` : '';
  const times = routeTimes.get(route.run_id) || {};
  const timeFields = `<div class="dispatch-run-times"><label class="field"><span>Agent left at</span><input type="datetime-local" data-run-departed="${esc(route.run_id)}" value="${esc(dateTimeInput(times.departed_at))}" data-tooltip="Record the time the agent left for this route."/></label><label class="field"><span>Agent arrived at</span><input type="datetime-local" data-run-arrived="${esc(route.run_id)}" value="${esc(dateTimeInput(times.arrived_at))}" data-tooltip="Record the arrival time for this route."/></label><button type="button" class="btn-ghost" data-save-run-times="${esc(route.run_id)}" data-tooltip="Save the departure and return timestamps for this agent route.">Save times</button></div>`;
  return `<details class="dispatch-saved-route" data-saved-route="${esc(route.run_id)}"><summary><span><b>${esc(agentName)}</b><small>${esc(routeStatus.replace('-', ' '))} · ${route.stops.length} stop${route.stops.length === 1 ? '' : 's'}${caseCount ? ` · ${caseCount} case${caseCount === 1 ? '' : 's'}` : ''}</small></span><span class="dispatch-route-view-label">View route</span></summary><div class="dispatch-saved-route-content"><ol class="dispatch-route-stops">${stops}</ol>${timeFields}${pickupAction}</div></details>`;
}

function renderSavedRoutes(agentId = null) {
  const routes = routeGroups().filter(route => !agentId || route.agent_id === agentId);
  return routes.map(renderSavedRoute).join('') || '<p class="dispatch-empty-note">No saved route for this agent and date yet.</p>';
}

function renderSavedRoutesSummary() {
  const routes = routeGroups();
  const activeRoutes = routes.filter(route => ['assigned','in-progress'].includes(route.status));
  const completedRoutes = routes.filter(route => !['assigned','in-progress'].includes(route.status));
  const stops = routes.reduce((count, route) => count + route.stops.length, 0);
  return `<section class="dispatch-route-review"><div class="dispatch-route-summary"><span aria-hidden="true">✓</span><div><b>Saved delivery routes</b><small>${routes.length} route${routes.length === 1 ? '' : 's'} · ${stops} stop${stops === 1 ? '' : 's'}</small></div></div>
    ${activeRoutes.length ? `<div class="dispatch-route-review-active">${activeRoutes.map(renderSavedRoute).join('')}</div>` : ''}
    ${completedRoutes.length ? `<details class="dispatch-completed-routes"><summary>Completed routes <span>${completedRoutes.length}</span></summary><div>${completedRoutes.map(renderSavedRoute).join('')}</div></details>` : ''}
  </section>`;
}

function renderDraftStops(agentId) {
  const stops = draftByAgent.get(agentId) || [];
  return stops.map((stop,index) => {
    const doctor = doctors.find(item => item.id === stop.doctor_id);
    return `<li class="dispatch-draft-stop"><span class="dispatch-stop-order">${String(index+1).padStart(2,'0')}</span><span class="dispatch-stop-details"><b>${esc(doctor?.clinic_name || doctor?.name || 'Clinic')}</b><small>${esc(doctor?.name || '')}${stop.case_ids.length ? ` · ${stop.case_ids.length} delivery case${stop.case_ids.length === 1 ? '' : 's'}` : ''}${stop.pickup ? ' · Pickup' : ''}</small></span><span class="dispatch-order-buttons"><button type="button" data-draft-order="up" data-agent-id="${esc(agentId)}" data-stop-index="${index}" aria-label="Move stop up" data-tooltip="Move this clinic earlier in the unsaved route." ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-draft-order="down" data-agent-id="${esc(agentId)}" data-stop-index="${index}" aria-label="Move stop down" data-tooltip="Move this clinic later in the unsaved route." ${index === stops.length-1 ? 'disabled' : ''}>↓</button><button type="button" class="dispatch-remove-stop" data-remove-draft="true" data-agent-id="${esc(agentId)}" data-stop-index="${index}" aria-label="Remove stop" data-tooltip="Remove this clinic and its cases from the unsaved route.">×</button></span></li>`;
  }).join('') || '<li class="dispatch-empty-note">Drag a clinic here, or select one and add it from the list.</li>';
}

export async function renderDeliveryPlanner({ savedOnly = false } = {}) {
  await loadPlanningData();
  if (!agents.some(agent => agent.id === selectedAgentId)) selectedAgentId = agents[0]?.id || '';
  if (savedOnly) return renderSavedRoutesSummary();
  const selectedAgent = agents.find(agent => agent.id === selectedAgentId);
  const draftStops = selectedAgentId ? (draftByAgent.get(selectedAgentId) || []) : [];
  const selectedCount = [...selectedSources].filter(key => sourceGroups.some(group => group.key === key)).length;
  const hasDrafts = draftStops.length > 0;
  return `<section class="delivery-planner dispatch-interactive-planner">
    <header class="delivery-planner-heading"><div><span class="page-kicker">BUILD THE DELIVERY LIST</span><h2>Choose clinics, add pickups, send to an agent</h2><p>Choose an agent, add clinic groups directly to the route, and send the ordered list when it is ready. Use checkboxes to add several groups at once.</p></div></header>
    ${unmatchedCases ? `<p class="dispatch-profile-warning"><b>${unmatchedCases} case${unmatchedCases === 1 ? '' : 's'} need a saved doctor profile.</b> Link each case to a doctor before assigning it.</p>` : ''}
    ${agents.length ? `<div class="dispatch-route-toolbar"><label class="field"><span>Delivery agent</span><select id="delivery-agent-select" data-tooltip="Choose the agent who will receive this delivery list.">${agents.map(agent => `<option value="${esc(agent.id)}" ${agent.id === selectedAgentId ? 'selected' : ''}>${esc(agent.name)}</option>`).join('')}</select></label><span class="dispatch-route-date">Route date · <b>${dateLabel(planDate)}</b></span></div>
      <div class="dispatch-route-builder">
        <section class="dispatch-tray-column"><header class="dispatch-column-heading"><div><h3>Ready clinics</h3><p>Select one or more dentist groups, or drag them right.</p></div><button type="button" class="dispatch-select-all-clinics" data-toggle-all-source-groups data-tooltip="Select all clinic groups with ready cases for the chosen agent.">${selectedCount === sourceGroups.length && sourceGroups.length ? 'Clear all' : 'Select all'} <span class="dispatch-column-count">${sourceGroups.length}</span></button></header>
          <div class="dispatch-source-list">${renderSourceGroups()}</div>
          <footer class="dispatch-source-actions"><span>${selectedCount ? `${selectedCount} selected for bulk add` : 'Use “Add to route” for one clinic, or select several above.'}</span>${selectedCount ? '<button type="button" class="btn-primary" data-add-selected-route data-tooltip="Add all checked clinics and their cases to the chosen agent’s route.">Add selected groups</button>' : ''}</footer>
        </section>
        <section class="dispatch-route-list-panel"><header class="dispatch-column-heading"><div><h3>Delivery list</h3><p>${esc(selectedAgent?.name || '')} · Arrange stops before sending.</p></div><span class="dispatch-column-count">${draftStops.length}</span></header>
          <div class="dispatch-route-drop-zone" data-route-drop-zone="${esc(selectedAgentId)}"><ol class="dispatch-draft-stops">${renderDraftStops(selectedAgentId)}</ol></div>
          <div class="dispatch-pickup-picker"><label class="field"><span>Add a pickup clinic</span><select id="draft-pickup-select" ${selectedAgentId ? '' : 'disabled'}><option value="">Choose clinic to add pickup</option>${doctors.map(doctor => `<option value="${esc(doctor.id)}">${esc(doctor.clinic_name || doctor.name)}${doctor.clinic_name ? ` · ${esc(doctor.name)}` : ''}</option>`).join('')}</select></label><small>Choosing a clinic adds it to this unsaved route immediately.</small></div>
          ${hasDrafts ? `<footer class="dispatch-save-bar"><span>Ready to send ${draftStops.length} stop${draftStops.length === 1 ? '' : 's'} to ${esc(selectedAgent?.name || 'agent')}.</span><button type="button" class="btn-primary" data-save-dispatch-plan data-tooltip="Finalize this ordered delivery list, assign it to the selected agent, and send a notification.">Send to agent &amp; notify</button></footer>` : ''}
        </section>
      </div>
      <section class="dispatch-current-agent-routes"><header><h3>${esc(selectedAgent?.name || 'Agent')} · saved routes for ${dateLabel(planDate)}</h3><span>Mid-round pickups can be sent directly to an active route.</span></header>${renderSavedRoutes(selectedAgentId)}</section>`
    : '<div class="dispatch-board-empty"><b>No delivery agents available</b><p>Create a Delivery Agent account in Control Panel → Users first.</p></div>'}
  </section>`;
}

function addGroupsToAgent(agentId, keys) {
  const stops = draftByAgent.get(agentId) || [];
  const ownerByCase = new Set();
  for (const [ownerId, ownerStops] of draftByAgent) if (ownerId !== agentId) for (const stop of ownerStops) for (const id of stop.case_ids) ownerByCase.add(id);
  for (const key of keys) {
    const group = sourceGroups.find(item => item.key === key);
    if (!group) continue;
    let stop = stops.find(item => item.doctor_id === group.doctor.id);
    if (!stop) {
      stop = { doctor_id: group.doctor.id, case_ids: [], pickup: false };
      stops.push(stop);
    }
    for (const item of group.cases) {
      if (!assignedCaseIds.has(item.id) && !ownerByCase.has(item.id) && !stop.case_ids.includes(item.id)) stop.case_ids.push(item.id);
    }
  }
  draftByAgent.set(agentId, stops.filter(stop => stop.case_ids.length || stop.pickup));
  selectedSources.clear();
  markUnsaved(true);
}

function addPickup(agentId, doctorId) {
  if (!doctorId || !doctors.some(doctor => doctor.id === doctorId)) return false;
  const stops = draftByAgent.get(agentId) || [];
  let stop = stops.find(item => item.doctor_id === doctorId);
  if (!stop) { stop = { doctor_id: doctorId, case_ids: [], pickup: false }; stops.push(stop); }
  stop.pickup = true;
  draftByAgent.set(agentId, stops);
  markUnsaved(true);
  return true;
}

async function saveDraftAssignments() {
  const stops = draftByAgent.get(selectedAgentId) || [];
  if (!selectedAgentId || !stops.length) { notify('Add at least one clinic or pickup to the delivery list.', { type: 'error' }); return; }
  const agent = agents.find(item => item.id === selectedAgentId);
  const button = document.querySelector('[data-save-dispatch-plan]');
  if (button) { button.disabled = true; button.textContent = 'Sending route…'; }
  const { data: runId, error } = await supabase.rpc('create_delivery_run', {
    p_delivery_date: planDate,
    p_agent_id: selectedAgentId,
    p_stops: stops.map(stop => ({ doctor_id: stop.doctor_id, delivery: stop.case_ids.length > 0, pickup: stop.pickup, case_ids: stop.case_ids })),
  });
  if (error) {
    notify(error.message || 'Could not send this route.', { type: 'error' });
    if (button) { button.disabled = false; button.textContent = 'Send to agent & notify'; }
    return;
  }
  draftByAgent.delete(selectedAgentId);
  markUnsaved([...draftByAgent.values()].some(items => items.length));
  const { data: pushResult, error: pushError } = await supabase.functions.invoke('delivery-push', { body: { action: 'notify', run_id: runId } });
  const pushMissing = pushError || !pushResult?.sent;
  notify(`Route sent to ${agent?.name || 'agent'}.${pushMissing ? ' Push was unavailable; ask the agent to refresh their route.' : ' Agent notified.'}`, { type: pushMissing ? 'error' : 'success' });
  selectedSources.clear();
  await refreshPlanner();
  document.getElementById('app')?.dispatchEvent(new CustomEvent('carnix:delivery-plan-saved'));
}

async function saveRouteTimes(runId, button) {
  const departedInput = document.querySelector(`[data-run-departed="${CSS.escape(runId)}"]`);
  const arrivedInput = document.querySelector(`[data-run-arrived="${CSS.escape(runId)}"]`);
  const departedAt = dateTimeISO(departedInput?.value || '');
  const arrivedAt = dateTimeISO(arrivedInput?.value || '');
  if (departedAt && arrivedAt && new Date(arrivedAt) < new Date(departedAt)) {
    notify('Arrival time cannot be earlier than departure time.', { type: 'error' });
    arrivedInput?.focus();
    return;
  }
  button.disabled = true;
  button.textContent = 'Saving…';
  const { error } = await supabase.rpc('set_delivery_run_timestamps', { p_run_id: runId, p_departed_at: departedAt, p_arrived_at: arrivedAt });
  if (error) { button.disabled = false; button.textContent = 'Save times'; notify(error.message || 'Could not save route times.', { type: 'error' }); return; }
  notify('Agent departure and arrival times saved.');
  await refreshPlanner();
}

async function sendPickupToActiveRoute(runId, doctorId, button) {
  if (!doctorId) { notify('Choose a clinic for pickup.', { type: 'error' }); return; }
  if (button) { button.disabled = true; button.textContent = 'Sending pickup…'; }
  const { error } = await supabase.rpc('append_delivery_pickup', { p_run_id: runId, p_doctor_id: doctorId });
  if (error) {
    notify(error.message || 'Could not add this pickup to the route.', { type: 'error' });
    if (button) { button.disabled = false; button.textContent = 'Send pickup notification'; }
    return;
  }
  const route = routeGroups().find(item => item.run_id === runId);
  const agent = agents.find(item => item.id === route?.agent_id);
  const { data: pushResult, error: pushError } = await supabase.functions.invoke('delivery-push', { body: { action: 'notify_pickup', run_id: runId } });
  const pushMissing = pushError || !pushResult?.sent;
  notify(`Pickup added to ${agent?.name || 'the agent'}’s route.${pushMissing ? ' Push was unavailable; ask the agent to refresh.' : ' Pickup notification sent.'}`, { type: pushMissing ? 'error' : 'success' });
  await refreshPlanner();
  document.getElementById('app')?.dispatchEvent(new CustomEvent('carnix:delivery-plan-saved'));
}

async function refreshPlanner() {
  const planner = document.querySelector('.delivery-planner, .dispatch-route-review');
  if (!planner) return;
  const savedOnly = planner.classList.contains('dispatch-route-review');
  const expandedRunId = planner.querySelector('[data-saved-route][open]')?.dataset.savedRoute;
  planner.outerHTML = await renderDeliveryPlanner({ savedOnly });
  if (expandedRunId) {
    const refreshed = document.querySelector(`[data-saved-route="${CSS.escape(expandedRunId)}"]`);
    if (refreshed) refreshed.open = true;
  }
}

export function wireDeliveryPlanner() {
  wireDelayedTooltips();
  const root = document.getElementById('app');
  if (!root || root.dataset.deliveryPlannerWired) return;
  root.dataset.deliveryPlannerWired = 'true';
  root.addEventListener('change', async event => {
    if (event.target.matches('[data-source-select]')) {
      const key = event.target.dataset.sourceSelect;
      if (event.target.checked) selectedSources.add(key); else selectedSources.delete(key);
      await refreshPlanner();
      return;
    }
    if (event.target.id === 'draft-pickup-select') {
      const doctorId = event.target.value;
      if (!doctorId) return;
      if (!addPickup(selectedAgentId, doctorId)) { notify('Choose a clinic first.', { type: 'error' }); return; }
      notify('Pickup added to the unsaved route.');
      await refreshPlanner();
      return;
    }
    if (event.target.id !== 'delivery-agent-select') return;
    selectedAgentId = event.target.value;
    selectedSources.clear();
    await refreshPlanner();
  });
  root.addEventListener('click', async event => {
    const toggleAll = event.target.closest('[data-toggle-all-source-groups]');
    if (toggleAll) {
      const allSelected = sourceGroups.length > 0 && sourceGroups.every(group => selectedSources.has(group.key));
      selectedSources = new Set(allSelected ? [] : sourceGroups.map(group => group.key));
      await refreshPlanner();
      return;
    }
    const addSource = event.target.closest('[data-add-source]');
    if (addSource) {
      if (!selectedAgentId) { notify('Choose a delivery agent first.', { type: 'error' }); return; }
      addGroupsToAgent(selectedAgentId, [addSource.dataset.addSource]);
      await refreshPlanner();
      return;
    }
    const saveTimes = event.target.closest('[data-save-run-times]');
    if (saveTimes) { await saveRouteTimes(saveTimes.dataset.saveRunTimes, saveTimes); return; }
    const addSelected = event.target.closest('[data-add-selected-route]');
    if (addSelected) {
      if (!selectedAgentId) { notify('Choose a delivery agent first.', { type: 'error' }); return; }
      addGroupsToAgent(selectedAgentId, [...selectedSources]);
      await refreshPlanner();
      return;
    }
    const activePickup = event.target.closest('[data-send-active-pickup]');
    if (activePickup) {
      const runId = activePickup.dataset.sendActivePickup;
      const doctorId = root.querySelector(`[data-active-pickup-select="${CSS.escape(runId)}"]`)?.value;
      await sendPickupToActiveRoute(runId, doctorId, activePickup);
      return;
    }
    const remove = event.target.closest('[data-remove-draft]');
    if (remove) {
      const stops = draftByAgent.get(remove.dataset.agentId) || [];
      stops.splice(Number(remove.dataset.stopIndex), 1);
      draftByAgent.set(remove.dataset.agentId, stops);
      markUnsaved([...draftByAgent.values()].some(items => items.length));
      await refreshPlanner();
      return;
    }
    const draftOrder = event.target.closest('[data-draft-order]');
    if (draftOrder) {
      const stops = draftByAgent.get(draftOrder.dataset.agentId) || [];
      const index = Number(draftOrder.dataset.stopIndex);
      const target = draftOrder.dataset.draftOrder === 'up' ? index - 1 : index + 1;
      if (target >= 0 && target < stops.length) [stops[index],stops[target]] = [stops[target],stops[index]];
      markUnsaved(true);
      await refreshPlanner();
      return;
    }
    const reorder = event.target.closest('[data-reorder]');
    if (reorder) {
      const route = routeGroups().find(item => item.run_id === reorder.dataset.runId);
      if (!route) return;
      const stops = route.stops.sort((a,b) => a.stop_order-b.stop_order);
      const index = stops.findIndex(stop => stop.stop_id === reorder.dataset.stopId);
      const target = reorder.dataset.reorder === 'up' ? index - 1 : index + 1;
      if (target < 0 || target >= stops.length) return;
      [stops[index],stops[target]] = [stops[target],stops[index]];
      reorder.disabled = true;
      const { error } = await supabase.rpc('reorder_delivery_stops', { p_run_id: route.run_id, p_ordered_stop_ids: stops.map(stop => stop.stop_id) });
      if (error) { reorder.disabled = false; notify(error.message, { type: 'error' }); return; }
      await refreshPlanner();
      return;
    }
    if (event.target.closest('[data-save-dispatch-plan]')) { await saveDraftAssignments(); return; }
  });
  root.addEventListener('dragstart', event => {
    const source = event.target.closest('[data-source-key]');
    if (!source) return;
    event.dataTransfer?.setData('text/plain', source.dataset.sourceKey);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
  });
  root.addEventListener('dragover', event => {
    const zone = event.target.closest('[data-route-drop-zone]');
    if (!zone) return;
    event.preventDefault();
    zone.classList.add('is-drop-target');
  });
  root.addEventListener('dragleave', event => {
    const zone = event.target.closest('[data-route-drop-zone]');
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('is-drop-target');
  });
  root.addEventListener('drop', async event => {
    const zone = event.target.closest('[data-route-drop-zone]');
    if (!zone) return;
    event.preventDefault();
    const key = event.dataTransfer?.getData('text/plain');
    if (!key) return;
    addGroupsToAgent(zone.dataset.routeDropZone, [key]);
    await refreshPlanner();
  });
}
