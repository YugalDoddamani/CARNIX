const MODE_KEY = 'carnix-demo-mode-enabled';
const DATA_KEY = 'carnix-demo-workbench-v1';

const seedCases = () => {
  const today = new Date();
  today.setDate(today.getDate() + 3);
  const deliveryDate = today.toLocaleDateString('en-CA');
  return [
    { id: 'DEMO-1001', patient_identifier: 'DEMO-1001', doctor_name: 'Dr. Meera Rao', clinic_name: 'Coral Bay Dental', work: 'Crown', status: 'in-queue', delivery_date: deliveryDate, tray: 'DEMO-TRAY-A', qc_note: '' },
    { id: 'DEMO-1002', patient_identifier: 'DEMO-1002', doctor_name: 'Dr. Meera Rao', clinic_name: 'Coral Bay Dental', work: 'Bridge', status: 'received', delivery_date: deliveryDate, tray: 'DEMO-TRAY-A', qc_note: '' },
    { id: 'DEMO-1003', patient_identifier: 'DEMO-1003', doctor_name: 'Dr. Arjun Nair', clinic_name: 'Pearl Smile Studio', work: 'Implant crown', status: 'in-production', delivery_date: deliveryDate, tray: 'DEMO-TRAY-B', qc_note: '' },
    { id: 'DEMO-1004', patient_identifier: 'DEMO-1004', doctor_name: 'Dr. Asha Iyer', clinic_name: 'Lotus Dental Care', work: 'Veneer', status: 'quality-check', delivery_date: deliveryDate, tray: 'DEMO-TRAY-B', qc_note: '' },
    { id: 'DEMO-1005', patient_identifier: 'DEMO-1005', doctor_name: 'Dr. Kabir Shah', clinic_name: 'Oceanview Dental', work: 'Crown', status: 'ready-for-dispatch', delivery_date: deliveryDate, tray: 'DEMO-TRAY-C', qc_note: '' },
    { id: 'DEMO-1006', patient_identifier: 'DEMO-1006', doctor_name: 'Dr. Kabir Shah', clinic_name: 'Oceanview Dental', work: 'Night guard', status: 'ready-for-dispatch', delivery_date: deliveryDate, tray: 'DEMO-TRAY-C', qc_note: '' },
  ];
};

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const statusLabel = status => ({ 'in-queue': 'Received at lab', received: 'Received', 'in-production': 'In production', 'quality-check': 'Quality check', 'ready-for-dispatch': 'Ready for dispatch', dispatched: 'On delivery route', delivered: 'Delivered' })[status] || status;

export function isDemoModeEnabled() {
  try { return localStorage.getItem(MODE_KEY) === 'true'; } catch { return false; }
}

export function setDemoModeEnabled(enabled) {
  try {
    if (enabled) localStorage.setItem(MODE_KEY, 'true');
    else localStorage.removeItem(MODE_KEY);
    window.dispatchEvent(new CustomEvent('carnix:demo-mode-changed', { detail: { enabled: Boolean(enabled) } }));
    return true;
  } catch {
    return false;
  }
}

export function getDemoState() {
  try {
    const saved = JSON.parse(localStorage.getItem(DATA_KEY) || 'null');
    if (saved && Array.isArray(saved.cases) && saved.cases.every(item => item?.id && item?.status)) {
      return { cases: saved.cases, route: saved.route || null, selectedCaseIds: Array.isArray(saved.selectedCaseIds) ? saved.selectedCaseIds : [] };
    }
  } catch {}
  const initial = { cases: seedCases(), route: null, selectedCaseIds: [] };
  saveDemoState(initial);
  return initial;
}

function saveDemoState(state) {
  try { localStorage.setItem(DATA_KEY, JSON.stringify(state)); return true; }
  catch { return false; }
}

export function resetDemoState() {
  const initial = { cases: seedCases(), route: null, selectedCaseIds: [] };
  saveDemoState(initial);
  return initial;
}

function renderDemoCases(state) {
  const canSelectForRoute = !state.route || state.route.status === 'completed';
  const lanes = [
    { id: 'intake', title: 'Intake &amp; queue', statuses: ['in-queue', 'received'] },
    { id: 'production', title: 'Production', statuses: ['in-production'] },
    { id: 'qc', title: 'Quality check', statuses: ['quality-check'] },
    { id: 'ready', title: 'Ready for dispatch', statuses: ['ready-for-dispatch'] },
    { id: 'delivered', title: 'Route &amp; delivery', statuses: ['dispatched', 'delivered'] },
  ];
  return `<div class="demo-case-board">${lanes.map(lane => {
    const rows = state.cases.filter(item => lane.statuses.includes(item.status));
    return `<section class="demo-case-lane" data-demo-lane="${lane.id}"><header><h3>${lane.title}</h3><span>${rows.length}</span></header>${rows.map(item => {
      const action = item.status === 'in-queue' ? `<button type="button" data-demo-case-action="${escapeHtml(item.id)}" data-demo-next="received">Mark received</button>`
        : item.status === 'received' ? `<button type="button" data-demo-case-action="${escapeHtml(item.id)}" data-demo-next="in-production">Start production</button>`
          : item.status === 'in-production' ? `<button type="button" data-demo-case-action="${escapeHtml(item.id)}" data-demo-next="quality-check">Send to QC</button>`
            : item.status === 'quality-check' ? `<div class="demo-case-actions"><button type="button" data-demo-qc="pass" data-demo-case-action="${escapeHtml(item.id)}">QC pass</button><button type="button" class="demo-secondary" data-demo-qc="fail" data-demo-case-action="${escapeHtml(item.id)}">QC fail</button></div>`
              : item.status === 'ready-for-dispatch' ? `<label class="demo-select-case"><input type="checkbox" data-demo-select-case="${escapeHtml(item.id)}" ${state.selectedCaseIds.includes(item.id) ? 'checked' : ''} ${canSelectForRoute ? '' : 'disabled'}/> ${canSelectForRoute ? 'Add to demo route' : 'Finish active round first'}</label>`
                : item.status === 'dispatched' ? '<span class="demo-muted">Complete this stop in Route &amp; pickup.</span>' : '<span class="demo-muted">Workflow complete</span>';
      return `<article class="demo-case-card"><div class="demo-card-top"><span class="demo-case-id">${escapeHtml(item.patient_identifier)}</span><span class="demo-status">${escapeHtml(statusLabel(item.status))}</span></div><h4>${escapeHtml(item.clinic_name)}</h4><p>${escapeHtml(item.doctor_name)} · ${escapeHtml(item.work)}</p><div class="demo-card-meta"><span>${escapeHtml(item.delivery_date)}</span><span>${escapeHtml(item.tray)}</span></div>${item.qc_note ? `<p class="demo-qc-note">${escapeHtml(item.qc_note)}</p>` : ''}<div class="demo-card-actions">${action}</div></article>`;
    }).join('') || '<p class="demo-empty">No demo cases in this stage.</p>'}</section>`;
  }).join('')}</div>`;
}

function renderDemoRoute(state) {
  const route = state.route;
  if (!route) return `<section class="demo-route-panel"><header><div><h3>Demo delivery route</h3><p>Select one or more ready demo cases, then create a route for the simulated agent.</p></div><span class="demo-route-state">No route yet</span></header><div class="demo-create-route"><b>${state.selectedCaseIds.length} demo case${state.selectedCaseIds.length === 1 ? '' : 's'} selected</b><button type="button" class="btn-primary" data-demo-create-route ${state.selectedCaseIds.length ? '' : 'disabled'}>Create route for Demo Agent</button></div><p class="demo-safe-note">This only changes your demo data in this browser. It does not create a real delivery run or send a notification.</p></section>`;
  const stops = route.stops.map((stop, index) => `<li class="demo-route-stop"><span class="demo-stop-number">${String(index + 1).padStart(2, '0')}</span><div class="demo-stop-copy"><b>${escapeHtml(stop.clinic_name)}</b><small>${escapeHtml(stop.doctor_name)}${stop.caseIds.length ? ` · ${stop.caseIds.length} case${stop.caseIds.length === 1 ? '' : 's'}` : ''}${stop.pickupStatus ? ` · pickup ${escapeHtml(stop.pickupStatus)}` : ''}</small><div class="demo-stop-tasks">${stop.caseIds.length ? `<button type="button" data-demo-complete-delivery="${escapeHtml(stop.id)}" ${route.status !== 'in-progress' || stop.deliveryStatus === 'completed' ? 'disabled' : ''}>${stop.deliveryStatus === 'completed' ? 'Delivery complete' : 'Complete delivery'}</button>` : ''}${stop.pickupStatus ? `<button type="button" data-demo-complete-pickup="${escapeHtml(stop.id)}" ${route.status !== 'in-progress' || stop.pickupStatus === 'completed' ? 'disabled' : ''}>${stop.pickupStatus === 'completed' ? 'Pickup complete' : 'Complete pickup'}</button>` : ''}</div></div><div class="demo-stop-order"><button type="button" data-demo-reorder="up" data-demo-stop="${escapeHtml(stop.id)}" aria-label="Move stop up" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-demo-reorder="down" data-demo-stop="${escapeHtml(stop.id)}" aria-label="Move stop down" ${index === route.stops.length - 1 ? 'disabled' : ''}>↓</button></div></li>`).join('');
  const clinicOptions = [...new Map(state.cases.map(item => [item.clinic_name, item])).values()]
    .map(item => `<option value="${escapeHtml(item.clinic_name)}" data-doctor="${escapeHtml(item.doctor_name)}">${escapeHtml(item.clinic_name)} · ${escapeHtml(item.doctor_name)}</option>`).join('');
  const allDone = route.stops.every(stop => (!stop.caseIds.length || stop.deliveryStatus === 'completed') && (!stop.pickupStatus || stop.pickupStatus === 'completed'));
  return `<section class="demo-route-panel"><header><div><h3>Demo delivery route</h3><p>Assigned to <b>Demo Agent</b> · ${escapeHtml(route.date)}</p></div><span class="demo-route-state">${escapeHtml(route.status.replace('-', ' '))}</span></header><ol class="demo-route-stops">${stops}</ol><div class="demo-route-controls"><button type="button" class="btn-primary" data-demo-start-route ${route.status !== 'assigned' ? 'disabled' : ''}>${route.status === 'assigned' ? 'Start simulated round' : route.status === 'in-progress' ? 'Round in progress' : 'Round complete'}</button>${route.status === 'completed' ? `<div class="demo-create-route"><b>${state.selectedCaseIds.length} demo case${state.selectedCaseIds.length === 1 ? '' : 's'} selected for the next route</b><button type="button" class="btn-primary" data-demo-create-route ${state.selectedCaseIds.length ? '' : 'disabled'}>Create next demo route</button></div>` : ''}${['assigned', 'in-progress'].includes(route.status) ? `<div class="demo-pickup-controls"><label class="field"><span>Add a demo pickup ${route.status === 'in-progress' ? 'during the round' : 'to this route'}</span><select id="demo-pickup-clinic"><option value="">Choose clinic</option>${clinicOptions}</select></label><button type="button" class="btn-ghost" data-demo-add-pickup>+ Add pickup</button></div>` : ''}<p class="demo-safe-note">${allDone ? 'All route tasks are complete. This is a local simulation only.' : 'Use the stop actions to simulate delivery and pickup completion. No agent is notified.'}</p></div></section>`;
}

export function renderDemoWorkbench() {
  if (!isDemoModeEnabled()) return `<section class="demo-off"><h1>Demo mode is off</h1><p>Turn on the isolated demo workspace from Control Panel → Testing.</p><a class="btn-primary" href="#/control-panel">Open Control Panel</a></section>`;
  const state = getDemoState();
  const counts = state.cases.reduce((result, item) => { result[item.status] = (result[item.status] || 0) + 1; return result; }, {});
  return `<section class="demo-workbench"><header class="demo-workbench-header"><div><span class="page-kicker">ISOLATED TEST SPACE</span><h1>Demo Workbench</h1><p>Move sample cases through intake, production, QC, dispatch and delivery. Changes stay in this browser and never touch real cases.</p></div><div class="demo-workbench-actions"><a class="btn-ghost" href="#/control-panel">Control Panel</a><button type="button" class="btn-ghost" data-demo-reset>Reset demo cases</button></div></header><div class="demo-safety-banner"><b>Demo mode is on</b><span>Local-only sample data · no Supabase writes · no real agent notifications</span></div><div class="demo-summary"><div><span>Total demo cases</span><b>${state.cases.length}</b></div><div><span>In production</span><b>${counts['in-production'] || 0}</b></div><div><span>Ready for dispatch</span><b>${counts['ready-for-dispatch'] || 0}</b></div><div><span>Route status</span><b>${escapeHtml(state.route?.status || 'Not created')}</b></div></div><section class="demo-case-section"><header><div><h2>Demo cases</h2><p>Advance each case using the workflow actions. QC can pass or fail for testing.</p></div><span class="demo-case-total">${state.cases.length} sample cases</span></header>${renderDemoCases(state)}</section>${renderDemoRoute(state)}<footer class="demo-workbench-footer">Demo records use made-up clinic and patient references. Reset returns the six cases to their starting stages.</footer></section>`;
}

function mutateDemoState(mutator) {
  const state = getDemoState();
  mutator(state);
  saveDemoState(state);
  const host = document.getElementById('app')?.querySelector('.demo-workbench');
  if (host) host.outerHTML = renderDemoWorkbench();
}

export function wireDemoWorkbench() {
  const root = document.getElementById('app');
  if (!root || root.dataset.demoWorkbenchWired) return;
  root.dataset.demoWorkbenchWired = 'true';
  root.addEventListener('click', event => {
    const action = event.target.closest('[data-demo-case-action]');
    const qc = event.target.closest('[data-demo-qc]');
    if (action) {
      const { demoNext } = action.dataset;
      const caseId = action.dataset.demoCaseAction;
      mutateDemoState(state => {
        const item = state.cases.find(row => row.id === caseId);
        if (!item) return;
        if (qc?.dataset.demoQc === 'fail') { item.status = 'in-production'; item.qc_note = 'QC failed in demo. Correct the fit and retry.'; }
        else if (qc?.dataset.demoQc === 'pass') { item.status = 'ready-for-dispatch'; item.qc_note = 'QC passed in demo.'; }
        else if (demoNext) { item.status = demoNext; item.qc_note = ''; }
      });
      return;
    }
    if (event.target.closest('[data-demo-reset]')) {
      if (!window.confirm('Reset all demo cases and the simulated route to their starting state?')) return;
      resetDemoState();
      const host = root.querySelector('.demo-workbench');
      if (host) host.outerHTML = renderDemoWorkbench();
      return;
    }
    if (event.target.closest('[data-demo-create-route]')) {
      mutateDemoState(state => {
        const selected = state.cases.filter(item => state.selectedCaseIds.includes(item.id) && item.status === 'ready-for-dispatch');
        if (!selected.length || (state.route && state.route.status !== 'completed')) return;
        const groups = new Map();
        for (const item of selected) {
          if (!groups.has(item.clinic_name)) groups.set(item.clinic_name, { id: `stop-${groups.size + 1}`, clinic_name: item.clinic_name, doctor_name: item.doctor_name, caseIds: [], deliveryStatus: 'assigned', pickupStatus: null });
          groups.get(item.clinic_name).caseIds.push(item.id);
          item.status = 'dispatched';
        }
        state.route = { date: selected[0].delivery_date, status: 'assigned', stops: [...groups.values()] };
        state.selectedCaseIds = [];
      });
      return;
    }
    if (event.target.closest('[data-demo-start-route]')) {
      mutateDemoState(state => { if (state.route?.status === 'assigned') state.route.status = 'in-progress'; });
      return;
    }
    const delivery = event.target.closest('[data-demo-complete-delivery]');
    if (delivery) {
      mutateDemoState(state => {
        const stop = state.route?.stops.find(item => item.id === delivery.dataset.demoCompleteDelivery);
        if (!stop) return;
        stop.deliveryStatus = 'completed';
        for (const item of state.cases) if (stop.caseIds.includes(item.id)) item.status = 'delivered';
        if (state.route.stops.every(row => (!row.caseIds.length || row.deliveryStatus === 'completed') && (!row.pickupStatus || row.pickupStatus === 'completed'))) state.route.status = 'completed';
      });
      return;
    }
    const pickup = event.target.closest('[data-demo-complete-pickup]');
    if (pickup) {
      mutateDemoState(state => {
        const stop = state.route?.stops.find(item => item.id === pickup.dataset.demoCompletePickup);
        if (!stop) return;
        stop.pickupStatus = 'completed';
        if (state.route.stops.every(row => (!row.caseIds.length || row.deliveryStatus === 'completed') && (!row.pickupStatus || row.pickupStatus === 'completed'))) state.route.status = 'completed';
      });
      return;
    }
    const addPickup = event.target.closest('[data-demo-add-pickup]');
    if (addPickup) {
      const select = root.querySelector('#demo-pickup-clinic');
      const clinic = select?.value;
      const doctor = select?.selectedOptions?.[0]?.dataset.doctor;
      if (!clinic || !doctor) return;
      mutateDemoState(state => {
        if (!state.route || !['assigned', 'in-progress'].includes(state.route.status)) return;
        const existing = state.route.stops.find(stop => stop.clinic_name === clinic);
        if (existing && existing.deliveryStatus !== 'completed' && !existing.pickupStatus) existing.pickupStatus = 'assigned';
        else if (!existing) state.route.stops.push({ id: `stop-${Date.now()}`, clinic_name: clinic, doctor_name: doctor, caseIds: [], deliveryStatus: 'assigned', pickupStatus: 'assigned' });
      });
      return;
    }
    const reorder = event.target.closest('[data-demo-reorder]');
    if (reorder) {
      mutateDemoState(state => {
        const stops = state.route?.stops || [];
        const index = stops.findIndex(stop => stop.id === reorder.dataset.demoStop);
        const target = index + (reorder.dataset.demoReorder === 'up' ? -1 : 1);
        if (index < 0 || target < 0 || target >= stops.length) return;
        [stops[index], stops[target]] = [stops[target], stops[index]];
      });
    }
  });
  root.addEventListener('change', event => {
    const checkbox = event.target.closest('[data-demo-select-case]');
    if (!checkbox) return;
    const state = getDemoState();
    const id = checkbox.dataset.demoSelectCase;
    state.selectedCaseIds = state.selectedCaseIds.filter(item => item !== id);
    if (checkbox.checked) state.selectedCaseIds.push(id);
    saveDemoState(state);
    const host = root.querySelector('.demo-workbench');
    if (host) host.outerHTML = renderDemoWorkbench();
  });
}
