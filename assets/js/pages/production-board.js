import { supabase } from '../supabase.js?v=20261212-ui';
import { notify } from '../ui-feedback.js?v=20261212-1';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const dateText = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No estimate';
const statusText = value => value === 'in-queue' ? 'Awaiting receipt' : value === 'received' ? 'Waiting to start' : value === 'in-production' ? 'In production' : value === 'ready-for-dispatch' ? 'Completed' : 'Other';
let cases = [];
let search = '';

function renderColumns() {
  const role = document.body.dataset.role;
  const canUpdate = ['tech', 'admin', 'management'].includes(role);
  const canReceive = ['reception', 'admin', 'management'].includes(role);
  const filtered = list => list.filter(item => !search || [item.doctor_name, item.patient_identifier, ...(item.case_stages || []).map(stage => stage.case_type)].some(value => String(value || '').toLowerCase().includes(search.toLowerCase())));
  const columns = [
    ['in-queue', 'Awaiting receipt'],
    ['received', 'Waiting to start'],
    ['in-production', 'In production'],
    ['ready-for-dispatch', 'Completed · awaiting dispatch'],
  ];
  const card = item => `<article class="flow-case-card"><div><span class="flow-case-date">${escape(dateText(item.delivery_date))}</span><h3>${escape(item.patient_identifier || item.doctor_name || 'Case')}</h3><p>${escape(item.doctor_name)} · ${(item.case_stages || []).map(stage => escape(stage.case_type)).join(', ')}</p></div><span class="badge badge-primary">${escape(statusText(item.status))}</span>${canReceive && item.status === 'in-queue' ? `<button class="btn-primary" data-flow-status="received" data-case-id="${escape(item.id)}">Mark received</button>` : ''}${canUpdate && item.status === 'received' ? `<button class="btn-primary" data-flow-status="in-production" data-case-id="${escape(item.id)}">Start</button>` : ''}${canUpdate && item.status === 'in-production' ? `<button class="btn-primary" data-flow-status="ready-for-dispatch" data-case-id="${escape(item.id)}">Mark completed</button>` : ''}</article>`;
  return columns.map(([status,title]) => {const rows=filtered(cases.filter(item=>item.status===status));return `<section class="flow-column"><header><h2>${title}</h2><span>${rows.length}</span></header>${rows.map(card).join('') || '<p class="empty-row">No cases</p>'}</section>`;}).join('');
}

export async function renderProductionBoard() {
  const { data, error } = await supabase.from('cases')
    .select('id,received_date,doctor_name,patient_identifier,delivery_date,status,case_stages(case_type,label)')
    .in('status', ['in-queue', 'received', 'in-production', 'ready-for-dispatch'])
    .order('delivery_date', { ascending: true, nullsFirst: false }).limit(1000);
  if (error) throw error;
  cases = data ?? [];
  return `<section class="flow-board"><header class="ops-page-heading"><div><h1>Production</h1><p>Technicians update each case when work starts and when production is complete.</p></div><a href="#/notifications" class="btn-ghost">Notifications</a></header><div class="filter-row"><input id="flow-search" class="search-input" type="search" placeholder="Search doctor or case" value="${escape(search)}"/></div><div class="flow-columns" id="flow-columns">${renderColumns()}</div></section>`;
}

export function wireProductionBoard() {
  const root = document.getElementById('app');
  if (!root || root.dataset.flowBoardWired) return;
  root.dataset.flowBoardWired = 'true';
  root.addEventListener('input', event => {
    if (event.target.id !== 'flow-search') return;
    search = event.target.value.trim();
    const columns = document.getElementById('flow-columns');
    if (columns) columns.innerHTML = renderColumns();
  });
  root.addEventListener('click', async event => {
    const button = event.target.closest('[data-flow-status]');
    if (!button || document.body.dataset.route !== 'production') return;
    button.disabled = true;
    const { error } = await supabase.from('cases').update({ status: button.dataset.flowStatus }).eq('id', button.dataset.caseId);
    if (error) { button.disabled = false; notify(error.message, { type: 'error' }); return; }
    notify(({ received: 'Case received', 'in-production': 'Production started', 'ready-for-dispatch': 'Case marked complete' })[button.dataset.flowStatus]);
    const html = await renderProductionBoard();
    if (document.body.dataset.route === 'production') root.innerHTML = html;
  });
}
