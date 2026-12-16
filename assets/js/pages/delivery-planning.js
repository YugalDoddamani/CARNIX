import { supabase } from '../supabase.js?v=20261212-ui';
import { notify } from '../ui-feedback.js?v=20261212-1';

let planDate = new Date().toLocaleDateString('en-CA');
let doctors = [];
let readyCases = [];
let assignedCaseIds = new Set();
let agents = [];
let routeStops = [];
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const dateLabel = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';

async function loadPlanningData() {
  const [doctorResult, caseResult, assignedResult, agentResult, routesResult] = await Promise.all([
    supabase.from('doctors').select('id,doctor_code,name,clinic_name,address,latitude,longitude').eq('active', true).order('name').limit(1500),
    supabase.from('cases').select('id,doctor_id,doctor_name,patient_identifier,delivery_date,status').eq('status', 'ready-for-dispatch').eq('delivery_date', planDate).order('doctor_name').limit(1500),
    supabase.from('delivery_stop_cases').select('case_id').limit(5000),
    supabase.rpc('list_delivery_agents'),
    supabase.rpc('get_my_delivery_stops', { p_delivery_date: planDate }),
  ]);
  const failed = [doctorResult, caseResult, assignedResult, agentResult, routesResult].find(result => result.error);
  if (failed) throw failed.error;
  doctors = doctorResult.data || [];
  readyCases = caseResult.data || [];
  assignedCaseIds = new Set((assignedResult.data || []).map(item => item.case_id));
  agents = agentResult.data || [];
  routeStops = routesResult.data || [];
}

function doctorForCase(item) {
  return doctors.find(doctor => doctor.id === item.doctor_id)
    || doctors.find(doctor => doctor.name.trim().toLowerCase() === String(item.doctor_name || '').trim().toLowerCase());
}

function renderReadyGroups() {
  const byDoctor = new Map();
  for (const item of readyCases) {
    if (assignedCaseIds.has(item.id)) continue;
    const doctor = doctorForCase(item);
    if (!doctor) continue;
    if (!byDoctor.has(doctor.id)) byDoctor.set(doctor.id, { doctor, cases: [] });
    byDoctor.get(doctor.id).cases.push(item);
  }
  return [...byDoctor.values()].map(({ doctor, cases }) => `<label class="delivery-plan-option"><input type="checkbox" data-delivery-doctor="${esc(doctor.id)}" /><span><b>${esc(doctor.clinic_name || doctor.name)}</b><small>${esc(doctor.name)} · ${cases.length} ready case${cases.length === 1 ? '' : 's'}</small></span><span class="delivery-plan-ready">Ready</span></label>`).join('')
    || '<p class="delivery-plan-empty">No unassigned ready cases for this date.</p>';
}

function renderPickupGroups() {
  return doctors.map(doctor => `<label class="delivery-plan-option"><input type="checkbox" data-pickup-doctor="${esc(doctor.id)}" /><span><b>${esc(doctor.clinic_name || doctor.name)}</b><small>${esc(doctor.name)}${doctor.address ? ` · ${esc(doctor.address)}` : ' · Add a clinic location in Doctor directory'}</small></span><span class="delivery-plan-pickup">Pickup</span></label>`).join('')
    || '<p class="delivery-plan-empty">Add clinic profiles in Doctor directory before assigning pickups.</p>';
}

function routeGroups() {
  const grouped = new Map();
  for (const row of routeStops) {
    if (!grouped.has(row.run_id)) grouped.set(row.run_id, { run_id: row.run_id, agent_id: row.agent_id, status: row.run_status, stops: [] });
    grouped.get(row.run_id).stops.push(row);
  }
  return [...grouped.values()];
}

function renderRoutes() {
  const names = new Map(agents.map(agent => [agent.id, agent.name]));
  return routeGroups().map(route => `<article class="delivery-route-card"><header><div><span class="delivery-run-status">${esc(route.status.replace('-', ' '))}</span><h3>${esc(names.get(route.agent_id) || 'Delivery Agent')}</h3><p>${route.stops.length} clinic stop${route.stops.length === 1 ? '' : 's'} · ${dateLabel(planDate)}</p></div></header>
    <ol class="delivery-route-stops">${route.stops.sort((a,b)=>a.stop_order-b.stop_order).map((stop,index) => `<li><span class="delivery-route-order">${String(index+1).padStart(2,'0')}</span><span><b>${esc(stop.clinic_name || stop.doctor_name)}</b><small>${esc(stop.doctor_name)}${stop.delivery_status ? ` · Delivery ${Number(stop.delivery_case_count)} case${Number(stop.delivery_case_count)===1?'':'s'}` : ''}${stop.pickup_status ? ' · Pickup' : ''}</small></span><div class="delivery-order-controls"><button type="button" data-reorder="up" data-run-id="${esc(route.run_id)}" data-stop-id="${esc(stop.stop_id)}" aria-label="Move stop up" ${index===0?'disabled':''}>↑</button><button type="button" data-reorder="down" data-run-id="${esc(route.run_id)}" data-stop-id="${esc(stop.stop_id)}" aria-label="Move stop down" ${index===route.stops.length-1?'disabled':''}>↓</button></div></li>`).join('')}</ol></article>`).join('') || '<p class="delivery-plan-empty">No routes assigned for this date yet.</p>';
}

export async function renderDeliveryPlanner() {
  await loadPlanningData();
  const today = new Date().toLocaleDateString('en-CA');
  return `<section class="delivery-planner">
    <header class="delivery-planner-heading"><div><span class="page-kicker">DELIVERY PLANNING</span><h2>Build agent routes</h2><p>Ready cases and clinic pickups can be assigned independently across agents.</p></div><label class="delivery-date-picker"><span>Plan date</span><input type="date" id="delivery-plan-date" value="${esc(planDate)}" /></label></header>
    ${agents.length ? `<form id="delivery-plan-form"><div class="delivery-plan-toolbar"><label class="field"><span>Assign selected stops to</span><select name="agent_id" required><option value="">Choose a Delivery Agent</option>${agents.map(agent=>`<option value="${esc(agent.id)}">${esc(agent.name)}</option>`).join('')}</select></label><button class="btn-primary" type="submit">Assign selected stops</button></div>
      <div class="delivery-plan-columns"><section class="delivery-plan-group"><header><div><h3>Ready to deliver</h3><p>Only completed, unassigned cases scheduled for ${dateLabel(planDate)}.</p></div></header><div class="delivery-plan-options">${renderReadyGroups()}</div></section>
      <section class="delivery-plan-group"><header><div><h3>Clinic pickups</h3><p>Select clinics where incoming work needs collecting.</p></div></header><div class="delivery-plan-options delivery-pickup-options">${renderPickupGroups()}</div></section></div>
      <p class="auth-msg" id="delivery-plan-message" aria-live="polite"></p>
    </form>` : '<div class="delivery-plan-empty">Create a Delivery Agent account in Control Panel → Users before assigning routes.</div>'}
    <section class="delivery-planned-routes"><header><div><h3>Assigned routes</h3><p>Move stops up or down to set the driver’s sequence.</p></div></header><div class="delivery-route-list">${renderRoutes()}</div></section>
  </section>`;
}

async function assignSelectedStops(form) {
  const selectedDelivery = [...form.querySelectorAll('[data-delivery-doctor]:checked')].map(input => input.dataset.deliveryDoctor);
  const selectedPickups = [...form.querySelectorAll('[data-pickup-doctor]:checked')].map(input => input.dataset.pickupDoctor);
  if (!selectedDelivery.length && !selectedPickups.length) throw new Error('Select at least one delivery group or pickup clinic.');
  const stops = new Map();
  for (const doctorId of selectedDelivery) {
    const group = readyCases.filter(item => !assignedCaseIds.has(item.id) && doctorForCase(item)?.id === doctorId);
    if (!group.length) continue;
    stops.set(doctorId, { doctor_id: doctorId, delivery: true, pickup: false, case_ids: group.map(item => item.id) });
  }
  for (const doctorId of selectedPickups) {
    const stop = stops.get(doctorId) || { doctor_id: doctorId, delivery: false, pickup: false, case_ids: [] };
    stop.pickup = true;
    stops.set(doctorId, stop);
  }
  const { data: runId, error } = await supabase.rpc('create_delivery_run', {
    p_delivery_date: planDate,
    p_agent_id: new FormData(form).get('agent_id'),
    p_stops: [...stops.values()],
  });
  if (error) throw error;
  let pushMessage = '';
  const { data: pushResult, error: pushError } = await supabase.functions.invoke('delivery-push', { body: { action: 'notify', run_id: runId } });
  if (pushError) pushMessage = 'Route assigned, but the push notification could not be sent. Check the notification setup.';
  else if (!pushResult?.sent) pushMessage = pushResult?.message || 'Route assigned; the agent has not enabled push notifications yet.';
  if (pushMessage) notify(pushMessage, { type: 'error' });
  else notify('Route assigned and agent notified');
  return pushMessage;
}

export function wireDeliveryPlanner() {
  const root = document.getElementById('app');
  if (!root || root.dataset.deliveryPlannerWired) return;
  root.dataset.deliveryPlannerWired = 'true';
  root.addEventListener('change', async event => {
    if (event.target.id !== 'delivery-plan-date') return;
    planDate = event.target.value || new Date().toLocaleDateString('en-CA');
    const planner = root.querySelector('.delivery-planner');
    if (planner) planner.outerHTML = await renderDeliveryPlanner();
  });
  root.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id !== 'delivery-plan-form') return;
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    const message = form.querySelector('#delivery-plan-message');
    button.disabled = true;
    try {
      const pushMessage = await assignSelectedStops(form);
      message.textContent = pushMessage;
      message.className = pushMessage ? 'auth-msg error' : 'auth-msg';
      const html = await renderDeliveryPlanner();
      root.querySelector('.delivery-planner').outerHTML = html;
      window.dispatchEvent(new Event('carnix:data-changed'));
    } catch (error) {
      message.textContent = error.message || 'Could not assign the route.';
      message.className = 'auth-msg error';
      button.disabled = false;
    }
  });
  root.addEventListener('click', async event => {
    const button = event.target.closest('[data-reorder]');
    if (!button) return;
    const route = routeGroups().find(item => item.run_id === button.dataset.runId);
    if (!route) return;
    const ordered = route.stops.sort((a,b)=>a.stop_order-b.stop_order).map(item => item.stop_id);
    const index = ordered.indexOf(button.dataset.stopId);
    const next = button.dataset.reorder === 'up' ? index - 1 : index + 1;
    if (index < 0 || next < 0 || next >= ordered.length) return;
    [ordered[index], ordered[next]] = [ordered[next], ordered[index]];
    button.disabled = true;
    const { error } = await supabase.rpc('reorder_delivery_stops', { p_run_id: route.run_id, p_ordered_stop_ids: ordered });
    if (error) { button.disabled = false; notify(error.message, { type: 'error' }); return; }
    const planner = root.querySelector('.delivery-planner');
    if (planner) planner.outerHTML = await renderDeliveryPlanner();
  });
}
