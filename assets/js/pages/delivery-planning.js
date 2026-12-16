import { supabase } from '../supabase.js?v=20261212-ui';
import { notify } from '../ui-feedback.js?v=20261212-1';

let planDate = new Date().toLocaleDateString('en-CA');
export function setDeliveryPlanningDate(value) {
  if (value) planDate = value;
}
let doctors = [];
let readyCases = [];
let assignedCaseIds = new Set();
let agents = [];
let routeStops = [];
let availableDispatches = [];
let trayItems = [];
let sourceGroups = [];
let unmatchedCases = 0;
let draftByAgent = new Map();
let selectedSources = new Set();
let openPickupFor = new Set();
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const markUnsaved = dirty => document.getElementById('app')?.dispatchEvent(new CustomEvent('carnix:unsaved-changes', { detail: { dirty } }));
const dateLabel = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';

async function loadPlanningData() {
  const [doctorResult, caseResult, assignedResult, agentResult, routesResult, dispatchResult, trayResult] = await Promise.all([
    supabase.from('doctors').select('id,doctor_code,name,clinic_name,address,latitude,longitude').eq('active', true).order('name').limit(1500),
    supabase.from('cases').select('id,doctor_id,doctor_name,patient_identifier,delivery_date,status').eq('status', 'ready-for-dispatch').eq('delivery_date', planDate).order('doctor_name').limit(3000),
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
  sourceGroups = [...groups.values()].sort((a, b) => a.tray_code.localeCompare(b.tray_code) || (a.doctor.clinic_name || a.doctor.name).localeCompare(b.doctor.clinic_name || b.doctor.name));
}

function doctorForCase(item) {
  const linkedDoctor = doctors.find(doctor => doctor.id === item.doctor_id);
  if (linkedDoctor || item.doctor_id) return linkedDoctor || null;
  return doctors.find(doctor => doctor.name.trim().toLowerCase() === String(item.doctor_name || '').trim().toLowerCase()) || null;
}

function renderSourceGroups() {
  return availableDispatches.map(dispatch => {
    const trayGroups = sourceGroups.filter(group => group.dispatch_id === dispatch.id);
    const trayCode = trayGroups[0]?.tray_code || dispatch.dispatch_ref;
    const trayCaseCount = trayGroups.reduce((count, group) => count + group.cases.length, 0);
    return `<details class="dispatch-source-tray" open>
      <summary><span class="dispatch-tray-code">${esc(trayCode)}</span><span>${trayCaseCount} case${trayCaseCount === 1 ? '' : 's'} ready</span></summary>
      <div class="dispatch-source-groups">${trayGroups.map(group => renderSourceGroup(group)).join('') || '<p class="dispatch-empty-note">No unassigned cases in this tray.</p>'}</div>
    </details>`;
  }).join('') || '<div class="dispatch-board-empty"><span aria-hidden="true">▣</span><b>No trays waiting for delivery</b><p>Create a dispatch in Step 1 above. Its packed tray will appear here for agent assignment.</p></div>';
}

function renderSourceGroup(group) {
  const selected = selectedSources.has(group.key);
  const casesMarkup = group.cases.map(item => `<span class="dispatch-case-tag">${esc(item.patient_identifier || `Case ${String(item.id).slice(0, 8)}`)}${item.tray_slot ? ` · slot ${item.tray_slot}` : ''}</span>`).join('');
  return `<div class="dispatch-source-doctor ${selected ? 'is-selected' : ''}" role="button" tabindex="0" draggable="true" data-source-key="${esc(group.key)}" data-delivery-doctor="${esc(group.doctor.id)}" aria-pressed="${selected}" aria-label="Select or drag ${esc(group.doctor.name)} and ${group.cases.length} cases">
    <div class="dispatch-source-doctor-head"><span class="dispatch-drag-handle" aria-hidden="true">⠿</span><span class="dispatch-source-doctor-name"><b>${esc(group.doctor.clinic_name || group.doctor.name)}</b><small>${esc(group.doctor.name)} · ${group.cases.length} case${group.cases.length === 1 ? '' : 's'}</small></span><span class="dispatch-source-check" aria-hidden="true">${selected ? '✓' : '+'}</span></div>
    <div class="dispatch-case-tags">${casesMarkup}</div>
  </div>`;
}

function routeGroups() {
  const grouped = new Map();
  for (const row of routeStops) {
    if (!grouped.has(row.run_id)) grouped.set(row.run_id, { run_id: row.run_id, agent_id: row.agent_id, status: row.run_status, stops: [] });
    grouped.get(row.run_id).stops.push(row);
  }
  return [...grouped.values()];
}

function renderSavedRoutes(agentId) {
  return routeGroups().filter(route => route.agent_id === agentId).map(route => `<section class="dispatch-saved-route"><header><span class="dispatch-saved-status">${esc(route.status.replace('-', ' '))}</span><span>${route.stops.length} stop${route.stops.length === 1 ? '' : 's'}</span></header>
    <ol class="dispatch-route-stops">${route.stops.sort((a,b) => a.stop_order-b.stop_order).map((stop,index) => `<li><span class="dispatch-stop-order">${String(index+1).padStart(2,'0')}</span><span class="dispatch-stop-details"><b>${esc(stop.clinic_name || stop.doctor_name)}</b><small>${esc(stop.doctor_name)}${stop.delivery_status ? ` · ${Number(stop.delivery_case_count)} delivery case${Number(stop.delivery_case_count) === 1 ? '' : 's'}` : ''}${stop.pickup_status ? ' · Pickup' : ''}</small></span><span class="dispatch-order-buttons"><button type="button" data-reorder="up" data-run-id="${esc(route.run_id)}" data-stop-id="${esc(stop.stop_id)}" aria-label="Move ${esc(stop.doctor_name)} up" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-reorder="down" data-run-id="${esc(route.run_id)}" data-stop-id="${esc(stop.stop_id)}" aria-label="Move ${esc(stop.doctor_name)} down" ${index === route.stops.length-1 ? 'disabled' : ''}>↓</button></span></li>`).join('')}</ol></section>`).join('');
}

function renderDraftStops(agentId) {
  const stops = draftByAgent.get(agentId) || [];
  return stops.map((stop,index) => {
    const doctor = doctors.find(item => item.id === stop.doctor_id);
    return `<li class="dispatch-draft-stop"><span class="dispatch-stop-order">${String(index+1).padStart(2,'0')}</span><span class="dispatch-stop-details"><b>${esc(doctor?.clinic_name || doctor?.name || 'Clinic')}</b><small>${esc(doctor?.name || '')}${stop.case_ids.length ? ` · ${stop.case_ids.length} delivery case${stop.case_ids.length === 1 ? '' : 's'}` : ''}${stop.pickup ? ' · Pickup' : ''}</small></span><span class="dispatch-order-buttons"><button type="button" data-draft-order="up" data-agent-id="${esc(agentId)}" data-stop-index="${index}" aria-label="Move stop up" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-draft-order="down" data-agent-id="${esc(agentId)}" data-stop-index="${index}" aria-label="Move stop down" ${index === stops.length-1 ? 'disabled' : ''}>↓</button><button type="button" class="dispatch-remove-stop" data-remove-draft="true" data-agent-id="${esc(agentId)}" data-stop-index="${index}" aria-label="Remove stop">×</button></span></li>`;
  }).join('') || '<li class="dispatch-empty-note">Drop a doctor here or select one and tap “Assign selected”.</li>';
}

function renderAgentCard(agent) {
  const draftStops = draftByAgent.get(agent.id) || [];
  const assignedCount = routeGroups().filter(route => route.agent_id === agent.id).reduce((count, route) => count + route.stops.length, 0);
  const selectedCount = [...selectedSources].filter(key => sourceGroups.some(group => group.key === key)).length;
  const pickerOpen = openPickupFor.has(agent.id);
  const picker = pickerOpen ? `<div class="dispatch-pickup-picker"><label class="field"><span>Choose a clinic for pickup</span><select data-pickup-select="${esc(agent.id)}"><option value="">Choose a clinic</option>${doctors.map(doctor => `<option data-pickup-doctor="${esc(doctor.id)}" value="${esc(doctor.id)}">${esc(doctor.clinic_name || doctor.name)}${doctor.clinic_name ? ` · ${esc(doctor.name)}` : ''}</option>`).join('')}</select></label><button type="button" class="btn-primary" data-confirm-pickup="${esc(agent.id)}">Add pickup</button></div>` : '';
  return `<article class="dispatch-agent-card" data-agent-drop="${esc(agent.id)}">
    <header class="dispatch-agent-card-head"><span class="dispatch-agent-avatar" aria-hidden="true">${esc(agent.name.trim().slice(0,1).toUpperCase())}</span><span><b>${esc(agent.name)}</b><small>${assignedCount + draftStops.length} stop${assignedCount + draftStops.length === 1 ? '' : 's'} assigned</small></span></header>
    <div class="dispatch-agent-actions"><button type="button" class="btn-ghost" data-add-selected-agent="${esc(agent.id)}" ${selectedCount ? '' : 'disabled'}>Assign selected${selectedCount ? ` (${selectedCount})` : ''}</button><button type="button" class="btn-ghost dispatch-add-pickup" data-open-pickup="${esc(agent.id)}">+ Add pickup</button></div>
    ${picker}
    <div class="dispatch-agent-drop-zone" data-agent-drop-zone="${esc(agent.id)}" aria-label="Drop clinic groups here to assign to ${esc(agent.name)}">
      ${renderSavedRoutes(agent.id)}
      ${draftStops.length ? `<ol class="dispatch-draft-stops">${renderDraftStops(agent.id)}</ol>` : ''}
    </div>
  </article>`;
}

export async function renderDeliveryPlanner() {
  await loadPlanningData();
  const hasDrafts = [...draftByAgent.values()].some(stops => stops.length);
  return `<section class="delivery-planner dispatch-interactive-planner">
    <header class="delivery-planner-heading"><div><span class="dispatch-step">STEP 2</span><span class="page-kicker">SIMPLE ROUTE PLANNER</span><h2>Assign cases to delivery agents</h2><p>After creating a dispatch above, select or drag its clinic group to an agent. Save the assignment before handing over the tray.</p></div><label class="delivery-date-picker"><span>Dispatch date</span><input type="date" id="delivery-plan-date" value="${esc(planDate)}" /></label></header>
    ${unmatchedCases ? `<p class="dispatch-profile-warning"><b>${unmatchedCases} case${unmatchedCases === 1 ? '' : 's'} need a doctor profile.</b> Link the case to a saved doctor before assigning it.</p>` : ''}
    ${agents.length ? `<div class="dispatch-plan-board">
      <section class="dispatch-tray-column"><header class="dispatch-column-heading"><div><h3>Ready cases in trays</h3><p>Drag a clinic to an agent, or select it first.</p></div><span class="dispatch-column-count">${sourceGroups.reduce((n, group) => n + group.cases.length, 0)}</span></header>
        <div class="dispatch-source-list">${renderSourceGroups()}</div>
      </section>
      <section class="dispatch-agents-column"><header class="dispatch-column-heading"><div><h3>Delivery agents</h3><p>Each clinic is one stop. Use arrows to set visit order.</p></div><span class="dispatch-column-count">${agents.length}</span></header>
        <div class="dispatch-agent-grid">${agents.map(renderAgentCard).join('')}</div>
      </section>
    </div>
    ${hasDrafts ? `<footer class="dispatch-save-bar"><span>Assignments are not saved yet.</span><button type="button" class="btn-primary" data-save-dispatch-plan>Save assignments &amp; notify agents</button></footer>` : ''}`
    : '<div class="dispatch-board-empty"><b>No Delivery Agents available</b><p>Create a Delivery Agent account in Control Panel → Users first.</p></div>'}
    <section class="delivery-planned-routes"><header><div><h3>Next: hand over the prepared tray</h3><p>After saving agent assignments, use the Step 3 handover action below to mark the tray dispatched.</p></div></header></section>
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
  openPickupFor.delete(agentId);
  markUnsaved(true);
  return true;
}

async function saveDraftAssignments() {
  const pending = [...draftByAgent.entries()].filter(([,stops]) => stops.length);
  if (!pending.length) return;
  const button = document.querySelector('[data-save-dispatch-plan]');
  if (button) { button.disabled = true; button.textContent = 'Saving assignments…'; }
  let saved = 0;
  let pushWarnings = 0;
  let saveError = '';
  for (const [agentId, stops] of pending) {
    const { data: runId, error } = await supabase.rpc('create_delivery_run', {
      p_delivery_date: planDate,
      p_agent_id: agentId,
      p_stops: stops.map(stop => ({ doctor_id: stop.doctor_id, delivery: stop.case_ids.length > 0, pickup: stop.pickup, case_ids: stop.case_ids })),
    });
    if (error) {
      saveError = error.message || 'Could not save these assignments.';
      break;
    }
    saved += 1;
    draftByAgent.delete(agentId);
    markUnsaved([...draftByAgent.values()].some(items => items.length));
    const { data: pushResult, error: pushError } = await supabase.functions.invoke('delivery-push', { body: { action: 'notify', run_id: runId } });
    if (pushError || !pushResult?.sent) pushWarnings += 1;
  }
  if (saved) {
    const notice = `Assignments saved for ${saved} agent${saved === 1 ? '' : 's'}.`;
    notify(`${notice}${pushWarnings ? ' Some agents may not have push enabled.' : ' Agents notified.'}${saveError ? ` Remaining assignments were not saved: ${saveError}` : ''}`, { type: saveError || pushWarnings ? 'error' : 'success' });
    selectedSources.clear();
    await refreshPlanner();
    document.getElementById('app')?.dispatchEvent(new CustomEvent('carnix:delivery-plan-saved'));
  } else {
    notify(saveError || 'Could not save these assignments.', { type: 'error' });
    if (button) { button.disabled = false; button.textContent = 'Save assignments & notify agents'; }
  }
}

async function refreshPlanner() {
  const planner = document.querySelector('.delivery-planner');
  if (planner) planner.outerHTML = await renderDeliveryPlanner();
}

export function wireDeliveryPlanner() {
  const root = document.getElementById('app');
  if (!root || root.dataset.deliveryPlannerWired) return;
  root.dataset.deliveryPlannerWired = 'true';
  root.addEventListener('change', async event => {
    if (event.target.id === 'delivery-plan-date') {
      const hasDrafts = [...draftByAgent.values()].some(stops => stops.length);
      if (hasDrafts && !window.confirm('Changing the date will discard unsaved assignments. Continue?')) { event.target.value = planDate; return; }
      planDate = event.target.value || new Date().toLocaleDateString('en-CA');
      draftByAgent.clear();
      markUnsaved(false);
      selectedSources.clear();
      openPickupFor.clear();
      await refreshPlanner();
      return;
    }
  });
  root.addEventListener('click', async event => {
    const source = event.target.closest('[data-source-key]');
    if (source) {
      const key = source.dataset.sourceKey;
      if (selectedSources.has(key)) selectedSources.delete(key); else selectedSources.add(key);
      await refreshPlanner();
      return;
    }
    const assign = event.target.closest('[data-add-selected-agent]');
    if (assign) { addGroupsToAgent(assign.dataset.addSelectedAgent, [...selectedSources]); await refreshPlanner(); return; }
    const openPickup = event.target.closest('[data-open-pickup]');
    if (openPickup) {
      const id = openPickup.dataset.openPickup;
      if (openPickupFor.has(id)) openPickupFor.delete(id); else openPickupFor.add(id);
      await refreshPlanner();
      return;
    }
    const confirmPickup = event.target.closest('[data-confirm-pickup]');
    if (confirmPickup) {
      const agentId = confirmPickup.dataset.confirmPickup;
      const doctorId = root.querySelector(`[data-pickup-select="${CSS.escape(agentId)}"]`)?.value;
      if (!addPickup(agentId, doctorId)) { notify('Choose a clinic first.', { type: 'error' }); return; }
      await refreshPlanner();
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
      const button = reorder;
      button.disabled = true;
      const { error } = await supabase.rpc('reorder_delivery_stops', { p_run_id: route.run_id, p_ordered_stop_ids: stops.map(stop => stop.stop_id) });
      if (error) { button.disabled = false; notify(error.message, { type: 'error' }); return; }
      await refreshPlanner();
      return;
    }
    if (event.target.closest('[data-save-dispatch-plan]')) { await saveDraftAssignments(); return; }
  });
  root.addEventListener('keydown', async event => {
    const source = event.target.closest('[data-source-key]');
    if (!source || !['Enter',' '].includes(event.key)) return;
    event.preventDefault();
    const key = source.dataset.sourceKey;
    if (selectedSources.has(key)) selectedSources.delete(key); else selectedSources.add(key);
    await refreshPlanner();
  });
  root.addEventListener('dragstart', event => {
    const source = event.target.closest('[data-source-key]');
    if (!source) return;
    event.dataTransfer?.setData('text/plain', source.dataset.sourceKey);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
  });
  root.addEventListener('dragover', event => {
    const zone = event.target.closest('[data-agent-drop-zone]');
    if (!zone) return;
    event.preventDefault();
    zone.closest('.dispatch-agent-card')?.classList.add('is-drop-target');
  });
  root.addEventListener('dragleave', event => {
    const card = event.target.closest('.dispatch-agent-card');
    if (card && !card.contains(event.relatedTarget)) card.classList.remove('is-drop-target');
  });
  root.addEventListener('drop', async event => {
    const zone = event.target.closest('[data-agent-drop-zone]');
    if (!zone) return;
    event.preventDefault();
    const key = event.dataTransfer?.getData('text/plain');
    if (!key) return;
    addGroupsToAgent(zone.dataset.agentDropZone, [key]);
    await refreshPlanner();
  });
}
