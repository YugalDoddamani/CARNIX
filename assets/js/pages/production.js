import { supabase } from '../supabase.js?v=20261212-ui';
import { formatMoney } from '../formatting.js';
import { showPrompt } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { notify } from '../ui-feedback.js?v=20261212-1';
import { pageWindow, renderPagination } from '../list-pagination.js?v=20261212-list-1';

let state = { cases: [], tasks: [], reviews: [], dispatches: [], items: [], events: [], userId: null };
let caseFilter = 'all';
let caseSearch = '';
let casePage = 1;
let productionTab = 'cases';
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const statusLabel = value => String(value ?? '').replaceAll('-', ' ').replace(/\b\w/g, char => char.toUpperCase());
const archLabel = value => ({ upper: 'Upper / maxillary', lower: 'Lower / mandibular', both: 'Both arches', 'not-applicable': 'Not applicable' })[value] || '';
const archUnitSummary = item => [archLabel(item.arch), (item.tooth_units || []).join(', ')].filter(Boolean).join(' · ');
const dateLabel = value => value ? new Date(value.includes('T') ? value : `${value}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '—';
const timeLabel = value => value ? new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
const latestByCase = rows => rows.reduce((map, row) => {
  if (!map.has(row.case_id) || new Date(row.reviewed_at) > new Date(map.get(row.case_id).reviewed_at)) map.set(row.case_id, row);
  return map;
}, new Map());

function selectedCaseId() {
  const query = window.location.hash.split('?')[1] || '';
  return new URLSearchParams(query).get('case');
}

async function loadAllCases() {
  const rows = [];
  for (let page = 0; ; page += 1) {
    const { data, error } = await supabase.from('cases')
      .select('id,received_date,doctor_name,patient_identifier,delivery_date,status,arch,tooth_units,remake_of_case_id,created_at,case_stages(id,case_type,label,quantity,amount)')
      .order('received_date', { ascending: false }).order('id', { ascending: false })
      .range(page * 1000, (page + 1) * 1000 - 1);
    if (error) return { data: null, error };
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return { data: rows, error: null };
}

async function loadState(caseId = null) {
  const eventsQuery = supabase.from('case_events').select('id,case_id,event_type,actor_id,happened_at,payload');
  if (caseId) eventsQuery.eq('case_id', caseId).order('happened_at', { ascending: true });
  else eventsQuery.order('happened_at', { ascending: false }).limit(120);
  const [casesResult, tasksResult, reviewsResult, dispatchesResult, itemsResult, eventsResult, userResult] = await Promise.all([
    loadAllCases(),
    supabase.from('production_tasks').select('id,case_id,title,instructions,position,status,assigned_to,blocked_reason,started_at,completed_at,created_at').order('position').order('created_at').limit(1000),
    supabase.from('qc_reviews').select('id,case_id,outcome,reason,reviewed_at,reviewer_id,checklist_snapshot').order('reviewed_at', { ascending: false }).limit(1000),
    supabase.from('dispatches').select('id,dispatch_ref,destination,method,courier_name,status,tracking_reference,handover_person,dispatched_at,delivered_at,delivery_note,created_at').order('created_at', { ascending: false }).limit(1000),
    supabase.from('dispatch_items').select('id,dispatch_id,case_id,outcome,recipient,outcome_note').limit(2000),
    eventsQuery,
    supabase.auth.getUser(),
  ]);
  const errors = [casesResult, tasksResult, reviewsResult, dispatchesResult, itemsResult, eventsResult].filter(result => result.error);
  if (errors.length) throw new Error(errors.map(result => result.error.message).join(' · '));
  state = {
    cases: casesResult.data ?? [], tasks: tasksResult.data ?? [], reviews: reviewsResult.data ?? [],
    dispatches: dispatchesResult.data ?? [], items: itemsResult.data ?? [], events: eventsResult.data ?? [],
    userId: userResult.data?.user?.id ?? null,
  };
}

function renderTask(task) {
  const next = task.status === 'pending' ? 'in-progress' : task.status === 'in-progress' ? 'completed' : task.status === 'blocked' ? 'in-progress' : null;
  const button = next ? `<button class="p2-small-button" type="button" data-action="task-next" data-id="${escapeHTML(task.id)}">${task.status === 'pending' ? 'Start' : task.status === 'blocked' ? 'Resume' : 'Complete'}</button>` : '';
  const blockButton = task.status === 'pending' || task.status === 'in-progress'
    ? `<button class="p2-link-button" type="button" data-action="task-block" data-id="${escapeHTML(task.id)}">Block</button>` : '';
  const assignButton = state.userId && task.assigned_to !== state.userId
    ? `<button class="p2-link-button" type="button" data-action="task-assign" data-id="${escapeHTML(task.id)}">Assign to me</button>` : '';
  return `<li class="p2-task-row"><span class="p2-task-mark p2-task-${escapeHTML(task.status)}"></span><div class="p2-task-copy"><strong>${escapeHTML(task.title)}</strong><small>${statusLabel(task.status)}${task.assigned_to === state.userId ? ' · Assigned to me' : task.assigned_to ? ' · Assigned' : ' · Unassigned'}${task.blocked_reason ? ` · ${escapeHTML(task.blocked_reason)}` : ''}</small></div><div class="p2-task-actions">${assignButton}${blockButton}${button}</div></li>`;
}

function nextCaseAction(status) {
  const actions = {
    'in-queue': ['in-production', 'Start production'],
    received: ['in-production', 'Start production'],
    'delivery-failed': ['returned', 'Mark returned'],
    returned: ['in-production', 'Return to production'],
  };
  return actions[status] ?? null;
}

const WORKFLOW_STEPS = [
  { status: 'in-queue', title: 'Logged' },
  { status: 'received', title: 'Received' },
  { status: 'in-production', title: 'Production' },
  { status: 'quality-check', title: 'Quality check' },
  { status: 'ready-for-dispatch', title: 'Ready to dispatch' },
  { status: 'dispatched', title: 'Dispatched' },
  { status: 'delivered', title: 'Delivered' },
  { status: 'complete', title: 'Complete' },
];
const workflowIndex = status => ({
  'in-queue': 0, received: 1, 'in-production': 2, returned: 2,
  'quality-check': 3, 'ready-for-dispatch': 4, dispatched: 5,
  'delivery-failed': 5, delivered: 6, complete: 7,
}[status] ?? 0);

function renderCaseListCard(item, reviewsByCase, activeCaseIds) {
  const tasks = state.tasks.filter(task => task.case_id === item.id);
  const latestReview = reviewsByCase.get(item.id);
  const completeTasks = tasks.filter(task => task.status === 'completed').length;
  const types = (item.case_stages || []).map(stage => stage.case_type || stage.label).filter(Boolean);
  const dueText = item.delivery_date ? `Due ${dateLabel(item.delivery_date)}` : 'No due date';
  return `<article class="p2-case-list-card">
    <button class="p2-case-open" type="button" data-action="open-case" data-id="${escapeHTML(item.id)}">
      <div class="p2-case-open-main">
        <span class="p2-status p2-status-${escapeHTML(item.status)}">${statusLabel(item.status)}</span>
        <h3>${escapeHTML(item.doctor_name || 'Unnamed clinic')}</h3>
        <p>${escapeHTML(item.patient_identifier || 'No patient reference')}${types.length ? ` · ${escapeHTML([...new Set(types)].join(', '))}` : ''}</p>
      </div>
      <div class="p2-case-open-meta">
        <span class="p2-due">${dueText}</span>
        <span>${completeTasks}/${tasks.length} tasks</span>
        <span>QC ${escapeHTML(latestReview ? statusLabel(latestReview.outcome) : 'pending')}</span>
        ${activeCaseIds.has(item.id) ? '<span class="p2-active-dispatch">On dispatch</span>' : ''}
      </div>
      <span class="p2-open-arrow" aria-hidden="true">›</span>
    </button>
  </article>`;
}

function statusEventFor(events, status) {
  return events.find(event => event.event_type === 'case.status_changed' && event.payload?.to === status)
    || events.find(event => event.event_type === 'case.created' && event.payload?.status === status);
}

function renderWorkflowTimeline(item) {
  const currentIndex = workflowIndex(item.status);
  const eventByStatus = new Map(WORKFLOW_STEPS.map(step => [step.status, statusEventFor(state.events, step.status)]));
  return `<div class="p2-workflow-wrap">
    ${item.status === 'delivery-failed' || item.status === 'returned' ? `<div class="p2-workflow-exception p2-workflow-${escapeHTML(item.status)}">${item.status === 'returned' ? 'Returned to the lab' : 'Delivery needs attention'} · ${statusLabel(item.status)}</div>` : ''}
    <ol class="p2-workflow-steps">${WORKFLOW_STEPS.map((step, index) => {
      const stateClass = index < currentIndex ? 'is-complete' : index === currentIndex ? 'is-current' : 'is-upcoming';
      const event = eventByStatus.get(step.status);
      const fallback = step.status === 'in-queue' ? item.created_at || item.received_date : null;
      return `<li class="p2-workflow-step ${stateClass}"><span class="p2-workflow-marker">${index < currentIndex ? '✓' : index + 1}</span><div><strong>${step.title}</strong><small>${event ? timeLabel(event.happened_at) : fallback && index === currentIndex ? dateLabel(fallback) : index === currentIndex ? 'Current step' : 'Not reached'}</small></div></li>`;
    }).join('')}</ol>
  </div>`;
}

function eventSummary(event) {
  const payload = event.payload || {};
  if (event.event_type === 'case.status_changed') return `${statusLabel(payload.from)} → ${statusLabel(payload.to)}`;
  if (event.event_type === 'production.task_created') return payload.title || 'Production task added';
  if (event.event_type === 'production.task_updated') return `${payload.title || 'Task'} · ${statusLabel(payload.from_status)} → ${statusLabel(payload.to_status)}`;
  if (event.event_type === 'production.task_deleted') return `${payload.title || 'Production task'} removed`;
  if (event.event_type === 'qc.review_submitted') return `QC ${statusLabel(payload.outcome)}${payload.reason ? ` · ${payload.reason}` : ''}`;
  if (event.event_type === 'dispatch.status_changed') return `Dispatch ${statusLabel(payload.from)} → ${statusLabel(payload.to)}`;
  if (event.event_type === 'dispatch.case_added') return 'Added to dispatch';
  if (event.event_type === 'dispatch.case_outcome_changed') return `Delivery ${statusLabel(payload.from)} → ${statusLabel(payload.to)}`;
  return statusLabel(event.event_type.replaceAll('.', ' '));
}

function renderCaseDetail(item, reviewsByCase, activeCaseIds) {
  const tasks = state.tasks.filter(task => task.case_id === item.id);
  const reviews = state.reviews.filter(review => review.case_id === item.id).sort((a, b) => new Date(b.reviewed_at) - new Date(a.reviewed_at));
  const latestReview = reviewsByCase.get(item.id);
  const relatedDispatchItems = state.items.filter(row => row.case_id === item.id);
  const relatedDispatches = relatedDispatchItems.map(row => ({ item: row, dispatch: state.dispatches.find(dispatch => dispatch.id === row.dispatch_id) })).filter(row => row.dispatch);
  const active = !['delivered', 'complete'].includes(item.status);
  const next = nextCaseAction(item.status);
  const billableStages = item.case_stages || [];
  return `<section class="p2-case-detail">
    <div class="p2-detail-toolbar"><a class="p2-back-link" href="#/production">← All cases</a><button class="p2-button p2-button-secondary" type="button" data-action="refresh">Refresh</button></div>
    <header class="p2-detail-header"><div><span class="p2-status p2-status-${escapeHTML(item.status)}">${statusLabel(item.status)}</span><h1>${escapeHTML(item.doctor_name || 'Unnamed clinic')}</h1><p>${escapeHTML(item.patient_identifier || 'No patient reference')} · received ${dateLabel(item.received_date)}</p>${archUnitSummary(item) ? `<p class="p2-case-arch-units">${escapeHTML(archUnitSummary(item))}</p>` : ''}</div><div class="p2-detail-header-actions">${next ? `<button class="p2-button p2-button-primary" type="button" data-action="case-status" data-id="${escapeHTML(item.id)}" data-status="${escapeHTML(next[0])}">${escapeHTML(next[1])}</button>` : ''}${active && ['in-production', 'quality-check'].includes(item.status) ? `<button class="p2-button p2-button-secondary" type="button" data-action="qc-open" data-id="${escapeHTML(item.id)}">${item.status === 'quality-check' ? 'Review quality' : 'Submit QC'}</button>` : ''}${activeCaseIds.has(item.id) ? '<span class="p2-active-dispatch">On an active dispatch</span>' : ''}</div></header>
    <section class="p2-detail-section"><div class="p2-section-heading"><div><h2>Case progress</h2><p>Follow each stage from intake through delivery.</p></div><span class="p2-detail-due">${item.delivery_date ? `Promised ${dateLabel(item.delivery_date)}` : 'No promised date'}</span></div>${renderWorkflowTimeline(item)}</section>
    <div class="p2-detail-grid">
      <div class="p2-detail-main">
        <section class="p2-detail-section"><div class="p2-section-heading"><div><h2>Production tasks</h2><p>${tasks.filter(task => task.status === 'completed').length} of ${tasks.length} completed</p></div></div>
          <ul class="p2-task-list p2-detail-task-list">${tasks.length ? tasks.map(renderTask).join('') : '<li class="p2-empty-task">No production tasks recorded yet.</li>'}</ul>
          ${active ? `<form class="p2-add-task" data-task-form data-case-id="${escapeHTML(item.id)}"><label class="sr-only" for="detail-task-${escapeHTML(item.id)}">New production task</label><input id="detail-task-${escapeHTML(item.id)}" name="title" maxlength="120" placeholder="Add a production step" required /><button type="submit" aria-label="Add task">＋</button></form>` : ''}
        </section>
        <section class="p2-detail-section"><div class="p2-section-heading"><div><h2>Quality checks</h2><p>Latest review: ${escapeHTML(latestReview ? statusLabel(latestReview.outcome) : 'Not reviewed')}</p></div>${active && ['in-production', 'quality-check'].includes(item.status) ? `<button class="p2-link-button" type="button" data-action="qc-open" data-id="${escapeHTML(item.id)}">${latestReview ? 'Add review' : 'Start review'}</button>` : ''}</div>
          ${latestReview ? `<div class="p2-qc-summary"><span class="p2-qc-result p2-qc-${escapeHTML(latestReview.outcome)}">${statusLabel(latestReview.outcome)}</span><span>Reviewed ${timeLabel(latestReview.reviewed_at)}</span>${latestReview.reason ? `<p>${escapeHTML(latestReview.reason)}</p>` : ''}<ul>${(latestReview.checklist_snapshot || []).map(check => `<li><span>${escapeHTML(check.label)}${check.template_case_type ? `<small>Template: ${escapeHTML(check.template_case_type)} v${Number(check.template_version) || '?'}</small>` : ''}</span><b class="p2-check-result p2-check-${escapeHTML(check.result)}">${statusLabel(check.result)}</b></li>`).join('')}</ul></div>` : '<p class="p2-empty">A review will appear here once QC is submitted.</p>'}
        </section>
        <section class="p2-detail-section"><div class="p2-section-heading"><div><h2>Dispatch history</h2><p>Delivery handovers and outcomes for this case.</p></div></div>
          ${relatedDispatches.length ? `<div class="p2-case-dispatches">${relatedDispatches.map(({ item: dispatchItem, dispatch }) => `<article><div><b>${escapeHTML(dispatch.dispatch_ref)}</b><span>${escapeHTML(dispatch.destination)} · ${statusLabel(dispatch.status)}</span></div><span>${dispatch.dispatched_at ? `Handed over ${timeLabel(dispatch.dispatched_at)}` : statusLabel(dispatchItem.outcome)}</span>${dispatchItem.outcome_note ? `<p>${escapeHTML(dispatchItem.outcome_note)}</p>` : ''}</article>`).join('')}</div>` : '<p class="p2-empty">This case has not been added to a dispatch.</p>'}
        </section>
      </div>
      <aside class="p2-detail-aside">
        <section class="p2-detail-section"><div class="p2-section-heading"><div><h2>Case details</h2><p>Intake and billable work</p></div></div><dl class="p2-detail-facts"><div><dt>Doctor / clinic</dt><dd>${escapeHTML(item.doctor_name || '—')}</dd></div><div><dt>Patient reference</dt><dd>${escapeHTML(item.patient_identifier || '—')}</dd></div><div><dt>Received</dt><dd>${dateLabel(item.received_date)}</dd></div><div><dt>Delivery due</dt><dd>${dateLabel(item.delivery_date)}</dd></div></dl>${billableStages.length ? `<h3 class="p2-subheading">Billable stages</h3><ul class="p2-billable-stages">${billableStages.map(stage => `<li><span>${escapeHTML(stage.case_type || stage.label || 'Stage')} × ${Number(stage.quantity || 1)}</span><b>${formatMoney(stage.amount || 0)}</b></li>`).join('')}</ul>` : '<p class="p2-empty">No billable stages listed.</p>'}</section>
        <section class="p2-detail-section"><div class="p2-section-heading"><div><h2>Case activity</h2><p>Recorded events for this case</p></div></div><ol class="p2-case-timeline">${state.events.length ? state.events.map(event => `<li><span class="p2-timeline-dot"></span><div><b>${escapeHTML(statusLabel(event.event_type.replaceAll('.', ' ')))}</b><small>${escapeHTML(eventSummary(event))} · ${timeLabel(event.happened_at)}</small></div></li>`).join('') : '<li class="p2-empty-task">No case activity has been recorded yet.</li>'}</ol></section>
      </aside>
    </div>
    ${renderQcModal()}
  </section>`;
}

function renderDispatch(dispatch) {
  const items = state.items.filter(item => item.dispatch_id === dispatch.id);
  const statusActions = {
    preparing: ['dispatched', 'Record handover'],
    dispatched: ['in-transit', 'Mark in transit'],
    'in-transit': ['delivered', 'Confirm delivered'],
    'delivery-failed': ['returned', 'Mark returned'],
  };
  const action = statusActions[dispatch.status];
  return `<article class="p2-dispatch-card">
    <div class="p2-dispatch-heading"><div><span class="p2-dispatch-ref">${escapeHTML(dispatch.dispatch_ref)}</span><h3>${escapeHTML(dispatch.destination)}</h3></div><span class="p2-status p2-status-${escapeHTML(dispatch.status)}">${statusLabel(dispatch.status)}</span></div>
    <p class="p2-case-sub">${escapeHTML(dispatch.method)}${dispatch.courier_name ? ` · ${escapeHTML(dispatch.courier_name)}` : ''} · ${items.length} case${items.length === 1 ? '' : 's'}</p>
    ${dispatch.tracking_reference ? `<p class="p2-note">Reference: ${escapeHTML(dispatch.tracking_reference)}</p>` : ''}
    <ul class="p2-dispatch-items">${items.map(item => {
      const caseRecord = state.cases.find(record => record.id === item.case_id);
      return `<li><span>${escapeHTML(caseRecord?.patient_identifier || caseRecord?.doctor_name || 'Case')}</span><span class="p2-item-outcome">${statusLabel(item.outcome)}</span></li>`;
    }).join('') || '<li class="p2-empty-task">No cases attached.</li>'}</ul>
    ${action ? `<button class="p2-button p2-button-secondary" type="button" data-action="dispatch-status" data-id="${escapeHTML(dispatch.id)}" data-status="${escapeHTML(action[0])}">${escapeHTML(action[1])}</button>` : ''}
    ${dispatch.status === 'dispatched' || dispatch.status === 'in-transit' ? `<div class="p2-card-actions"><button class="p2-link-button" type="button" data-action="dispatch-status" data-id="${escapeHTML(dispatch.id)}" data-status="delivery-failed">Record failed delivery</button><button class="p2-link-button" type="button" data-action="dispatch-status" data-id="${escapeHTML(dispatch.id)}" data-status="returned">Record return</button></div>` : ''}
    ${dispatch.dispatched_at ? `<small class="p2-timestamp">Handed over ${timeLabel(dispatch.dispatched_at)}</small>` : ''}
  </article>`;
}

function renderQcModal() {
  return `<div class="p2-modal-backdrop" id="p2-qc-modal" hidden><section class="p2-modal" role="dialog" aria-modal="true" aria-labelledby="p2-qc-title">
    <header><div><span class="page-kicker">QUALITY CONTROL</span><h2 id="p2-qc-title">Review this case</h2></div><button type="button" class="p2-close" data-action="qc-close" aria-label="Close">×</button></header>
    <form id="p2-qc-form"><input type="hidden" name="case_id" />
      <p class="p2-form-hint">Write the checks you actually performed. No checklist is assumed by the app.</p>
      <div id="p2-checklist-items"><div class="p2-check-item"><input name="label" maxlength="160" placeholder="Inspection item" required /><select name="result" aria-label="Check result"><option value="pass">Pass</option><option value="fail">Fail</option><option value="not-applicable">Not applicable</option></select><button type="button" data-action="qc-remove-item" aria-label="Remove check">×</button></div></div>
      <button type="button" class="p2-link-button" data-action="qc-add-item">＋ Add another check</button>
      <label class="p2-field">Overall result<select name="outcome"><option value="passed">Passed</option><option value="failed">Failed</option><option value="requires-review">Requires review</option></select></label>
      <label class="p2-field">Reason <textarea name="reason" rows="3" placeholder="Required when failed or review is needed"></textarea></label>
      <div class="p2-modal-actions"><button type="button" class="p2-button p2-button-secondary" data-action="qc-close">Cancel</button><button type="submit" class="p2-button p2-button-primary">Save QC review</button></div>
    </form>
  </section></div>`;
}

function matchesCaseFilter(item) {
  if (caseFilter === 'active') return !['delivered', 'complete'].includes(item.status);
  if (caseFilter !== 'all') return item.status === caseFilter;
  return true;
}

function renderCaseList(reviewsByCase, activeCaseIds) {
  const filtered = state.cases.filter(item => {
    if (!matchesCaseFilter(item)) return false;
    if (!caseSearch.trim()) return true;
    const query = caseSearch.trim().toLowerCase();
    const stages = (item.case_stages || []).map(stage => `${stage.case_type || ''} ${stage.label || ''}`).join(' ');
    return [item.doctor_name, item.patient_identifier, item.status, stages, archUnitSummary(item)].some(value => String(value || '').toLowerCase().includes(query));
  });
  const page = pageWindow(filtered, casePage, 20);
  casePage = page.page;
  const filters = [
    ['all', 'All cases'], ['active', 'Active'], ['in-queue', 'In queue'],
    ['received', 'Received'], ['in-production', 'In production'], ['quality-check', 'QC'],
    ['ready-for-dispatch', 'Ready'], ['dispatched', 'Dispatched'], ['delivery-failed', 'Delivery failed'],
    ['returned', 'Returned'], ['delivered', 'Delivered'], ['complete', 'Complete'],
  ];
  return `<section class="p2-section p2-cases-browser" id="p2-cases-panel" ${productionTab !== 'cases' ? 'hidden' : ''}>
    <div class="p2-case-browser-heading"><div><h2>All cases</h2><p>Open a case to see its progress, tasks, quality checks, dispatch history, and activity.</p></div><span class="p2-result-count">${filtered.length} shown</span></div>
    <div class="p2-case-browser-controls"><input type="search" id="p2-case-search" value="${escapeHTML(caseSearch)}" placeholder="Search clinic, patient reference, or case type…"/><select id="p2-case-filter" aria-label="Filter cases">${filters.map(([value, label]) => `<option value="${value}" ${caseFilter === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
    <div class="p2-case-list">${page.items.map(item => renderCaseListCard(item, reviewsByCase, activeCaseIds)).join('') || '<div class="p2-empty">No cases match this view.</div>'}</div>
    <div id="p2-case-pagination">${renderPagination(page, 'production-cases')}</div>
  </section>`;
}

function renderDispatchWorkspace(qcReady, reference) {
  return `<section class="p2-section p2-dispatch-workspace" id="p2-dispatch-panel" ${productionTab !== 'dispatches' ? 'hidden' : ''}>
    <div class="p2-case-browser-heading"><div><h2>Dispatch runs</h2><p>Only QC-passed cases in “Ready for dispatch” can be handed over.</p></div></div>
    ${qcReady.length ? `<form id="p2-dispatch-form" class="p2-dispatch-form"><input type="hidden" name="dispatch_ref" value="${escapeHTML(reference)}"/><div class="p2-dispatch-fields"><label class="p2-field">Destination / clinic<input name="destination" maxlength="160" required /></label><label class="p2-field">Method<input name="method" maxlength="80" placeholder="Lab pickup, staff delivery…" required /></label><label class="p2-field">Courier / person<input name="courier_name" maxlength="120" /></label></div><fieldset><legend>Select ready cases</legend>${qcReady.map(item => `<label class="p2-case-choice"><input type="checkbox" name="case_ids" value="${escapeHTML(item.id)}"/><span><b>${escapeHTML(item.patient_identifier || item.doctor_name || 'Case')}</b><small>${escapeHTML(item.doctor_name)} · due ${dateLabel(item.delivery_date)}</small></span></label>`).join('')}</fieldset><button class="p2-button p2-button-primary" type="submit">Create dispatch run</button></form>` : '<p class="p2-empty">No QC-cleared cases are waiting for dispatch.</p>'}
    <div class="p2-dispatch-grid">${state.dispatches.map(renderDispatch).join('') || '<p class="p2-empty">No dispatch runs recorded yet.</p>'}</div>
  </section>`;
}

function renderRecentActivity() {
  return `<section class="p2-section p2-recent-activity"><div class="p2-section-heading"><div><h2>Recent activity</h2><p>Operational events recorded for cases.</p></div></div><ul class="p2-event-list">${state.events.slice(0, 8).map(event => {
    const record = state.cases.find(item => item.id === event.case_id);
    return `<li><span class="p2-event-dot"></span><div><strong>${escapeHTML(statusLabel(event.event_type.replaceAll('.', ' ')))}</strong><small>${escapeHTML(record?.patient_identifier || record?.doctor_name || 'Case')} · ${escapeHTML(eventSummary(event))} · ${timeLabel(event.happened_at)}</small></div></li>`;
  }).join('') || '<li class="p2-empty-task">No operational events yet.</li>'}</ul></section>`;
}

export async function renderProduction() {
  const caseId = selectedCaseId();
  await loadState(caseId);
  const reviewsByCase = latestByCase(state.reviews);
  const activeCaseIds = new Set(state.items.filter(item => state.dispatches.some(dispatch => dispatch.id === item.dispatch_id && ['preparing', 'dispatched', 'in-transit'].includes(dispatch.status))).map(item => item.case_id));
  const active = state.cases.filter(item => !['delivered', 'complete'].includes(item.status));
  const qcReady = state.cases.filter(item => item.status === 'ready-for-dispatch' && reviewsByCase.get(item.id)?.outcome === 'passed' && !activeCaseIds.has(item.id));
  const openTasks = state.tasks.filter(task => task.status !== 'completed').length;
  const activeDispatches = state.dispatches.filter(dispatch => ['preparing', 'dispatched', 'in-transit'].includes(dispatch.status));

  if (caseId) {
    const item = state.cases.find(record => record.id === caseId);
    if (!item) return `<section class="p2-page"><a class="p2-back-link" href="#/production">← All cases</a><div class="p2-empty">This case could not be found. It may have been removed or you may not have access.</div></section>`;
    return `<section class="p2-page p2-page-detail">
      <header class="p2-page-header"><div><span class="page-kicker">WORKSPACE / PRODUCTION / CASE</span><p>Follow this case from intake to delivery.</p></div></header>
      ${renderCaseDetail(item, reviewsByCase, activeCaseIds)}
    </section>`;
  }

  const reference = `DSP-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  return `<section class="p2-page">
    <header class="p2-page-header"><div><span class="page-kicker">WORKSPACE / PRODUCTION</span><h1>Production</h1><p>One clear list of every case and where it is in the workflow.</p></div><button class="p2-button p2-button-secondary" type="button" data-action="refresh">Refresh</button></header>
    <div class="p2-kpis"><div><span>All cases</span><strong>${state.cases.length}</strong></div><div><span>Active cases</span><strong>${active.length}</strong></div><div><span>Open tasks</span><strong>${openTasks}</strong></div><div><span>Ready for dispatch</span><strong>${qcReady.length}</strong></div></div>
    <nav class="p2-tabs" aria-label="Production workspace"><button type="button" data-action="production-tab" data-tab="cases" aria-pressed="${productionTab === 'cases'}">All cases <span>${state.cases.length}</span></button><button type="button" data-action="production-tab" data-tab="dispatches" aria-pressed="${productionTab === 'dispatches'}">Dispatch runs <span>${activeDispatches.length}</span></button></nav>
    ${renderCaseList(reviewsByCase, activeCaseIds)}
    ${renderDispatchWorkspace(qcReady, reference)}
    ${renderRecentActivity()}
  </section>`;
}

function showMessage(message, error = false) {
  if (document.body.dataset.route !== 'production') return;
  notify(message, { type: error ? 'error' : 'success' });
}
async function refresh() {
  const root = document.getElementById('app');
  if (!root || document.body.dataset.route !== 'production') return;
  root.innerHTML = '<div class="p2-loading" role="status">Loading production data…</div>';
  try {
    const html = await renderProduction();
    if (document.body.dataset.route !== 'production') return;
    root.innerHTML = html;
    wireProduction();
  } catch (error) {
    if (document.body.dataset.route !== 'production') return;
    root.innerHTML = `<section class="p2-page"><div class="p2-error" role="alert">Could not load production data: ${escapeHTML(error.message)}</div><button type="button" class="p2-button p2-button-secondary" data-action="refresh">Try again</button></section>`;
    wireProduction();
  }
}

async function updateCaseStatus(caseId, status) {
  const { error } = await supabase.from('cases').update({ status }).eq('id', caseId);
  if (error) throw error;
}

async function handleAction(action, button) {
  if (action === 'refresh') return refresh();
  if (action === 'open-case') {
    window.location.hash = `#/production?case=${encodeURIComponent(button.dataset.id)}`;
    return;
  }
  if (action === 'back-to-cases') {
    window.location.hash = '#/production';
    return;
  }
  if (action === 'production-tab') {
    productionTab = button.dataset.tab === 'dispatches' ? 'dispatches' : 'cases';
    const casesPanel = document.getElementById('p2-cases-panel');
    const dispatchPanel = document.getElementById('p2-dispatch-panel');
    if (casesPanel) casesPanel.hidden = productionTab !== 'cases';
    if (dispatchPanel) dispatchPanel.hidden = productionTab !== 'dispatches';
    document.querySelectorAll('.p2-tabs [data-action="production-tab"]').forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.tab === productionTab)));
    return;
  }
  if (action === 'scroll') {
    document.getElementById(button.dataset.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (action === 'qc-close') {
    const modal = document.getElementById('p2-qc-modal');
    if (modal) modal.hidden = true;
    return;
  }
  if (action === 'qc-open') {
    const modal = document.getElementById('p2-qc-modal');
    const form = document.getElementById('p2-qc-form');
    if (modal && form) {
      form.reset();
      form.elements.case_id.value = button.dataset.id;
      const rows = form.querySelectorAll('.p2-check-item');
      rows.forEach((row, index) => { if (index > 0) row.remove(); });
      const reason = form.querySelector('[name="reason"]');
      if (reason) reason.required = false;
      modal.hidden = false;
      form.querySelector('input[name="label"]')?.focus();
    }
    return;
  }
  if (action === 'qc-add-item') {
    const list = document.getElementById('p2-checklist-items');
    if (list) {
      const row = document.createElement('div');
      row.className = 'p2-check-item';
      row.innerHTML = '<input name="label" maxlength="160" placeholder="Inspection item" required /><select name="result" aria-label="Check result"><option value="pass">Pass</option><option value="fail">Fail</option><option value="not-applicable">Not applicable</option></select><button type="button" data-action="qc-remove-item" aria-label="Remove check">×</button>';
      list.append(row);
    }
    return;
  }
  if (action === 'qc-remove-item') {
    const rows = document.querySelectorAll('.p2-check-item');
    if (rows.length > 1) button.closest('.p2-check-item')?.remove();
    return;
  }
  if (action === 'case-status') {
    await updateCaseStatus(button.dataset.id, button.dataset.status);
    await refresh();
    return;
  }
  if (action.startsWith('task-')) {
    const task = state.tasks.find(item => item.id === button.dataset.id);
    if (!task) throw new Error('Task not found. Refresh and try again.');
    const update = {};
    if (action === 'task-assign') update.assigned_to = state.userId;
    if (action === 'task-next') {
      const nextStatus = task.status === 'pending' || task.status === 'blocked' ? 'in-progress' : 'completed';
      update.status = nextStatus;
    }
    if (action === 'task-block') {
      const reason = await showPrompt('Add a short note explaining why this task is blocked.', { title: 'Block task', placeholder: 'Reason', confirmLabel: 'Save reason' });
      if (!reason?.trim()) return false;
      update.status = 'blocked';
      update.blocked_reason = reason.trim();
    }
    const { error } = await supabase.from('production_tasks').update(update).eq('id', task.id);
    if (error) throw error;
    await refresh();
    return;
  }
  if (action === 'dispatch-status') {
    const dispatch = state.dispatches.find(item => item.id === button.dataset.id);
    if (!dispatch) throw new Error('Dispatch not found. Refresh and try again.');
    const next = button.dataset.status;
    const { error } = await supabase.rpc('update_dispatch_workflow', {
      p_dispatch_id: dispatch.id,
      p_status: next,
      p_tracking_reference: null,
      p_delivery_note: null,
    });
    if (error) throw error;
    await refresh();
    return;
  }
}

function paintCaseList() {
  const panel = document.getElementById('p2-cases-panel');
  if (!panel) return;
  const reviewsByCase = latestByCase(state.reviews);
  const activeCaseIds = new Set(state.items.filter(item => state.dispatches.some(dispatch => dispatch.id === item.dispatch_id && ['preparing', 'dispatched', 'in-transit'].includes(dispatch.status))).map(item => item.case_id));
  const template = document.createElement('template');
  template.innerHTML = renderCaseList(reviewsByCase, activeCaseIds);
  const nextPanel = template.content.querySelector('#p2-cases-panel');
  if (!nextPanel) return;
  panel.querySelector('.p2-case-list')?.replaceWith(nextPanel.querySelector('.p2-case-list'));
  panel.querySelector('.p2-result-count')?.replaceWith(nextPanel.querySelector('.p2-result-count'));
  panel.querySelector('#p2-case-pagination')?.replaceWith(nextPanel.querySelector('#p2-case-pagination'));
}

function wireProduction() {
  const root = document.getElementById('app');
  if (!root || root.dataset.productionWired === 'true') return;
  root.dataset.productionWired = 'true';
  root.addEventListener('click', async event => {
    if (document.body.dataset.route !== 'production') return;
    const pageButton = event.target.closest('button[data-list-page="production-cases"]');
    if (pageButton) {
      casePage = Number(pageButton.dataset.page);
      paintCaseList();
      return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    event.preventDefault();
    try {
      button.disabled = true;
      const completed = await handleAction(button.dataset.action, button);
      if (completed === false) { button.disabled = false; return; }
      const action = button.dataset.action;
      if (action === 'case-status') showMessage(`Case moved to ${statusLabel(button.dataset.status)}`);
      else if (action === 'task-assign') showMessage('Task assigned to you');
      else if (action.startsWith('task-')) showMessage('Task updated');
      else if (action === 'dispatch-status') showMessage('Dispatch updated');
    } catch (error) {
      showMessage(error.message || 'Action failed. Please retry.', true);
      button.disabled = false;
    }
  });
  root.addEventListener('submit', async event => {
    if (document.body.dataset.route !== 'production') return;
    const taskForm = event.target.closest('[data-task-form]');
    const qcForm = event.target.closest('#p2-qc-form');
    const dispatchForm = event.target.closest('#p2-dispatch-form');
    if (!taskForm && !qcForm && !dispatchForm) return;
    event.preventDefault();
    const submitButton = event.submitter;
    if (submitButton) submitButton.disabled = true;
    let successMessage = 'Saved';
    try {
      if (taskForm) {
        const title = new FormData(taskForm).get('title')?.toString().trim();
        if (!title) throw new Error('Enter a task name.');
        const { error } = await supabase.from('production_tasks').insert({ case_id: taskForm.dataset.caseId, title, position: state.tasks.filter(task => task.case_id === taskForm.dataset.caseId).length, created_by: state.userId });
        if (error) throw error;
        successMessage = 'Task added';
      }
      if (qcForm) {
        const data = new FormData(qcForm);
        const labels = [...qcForm.querySelectorAll('.p2-check-item input[name="label"]')];
        const results = [...qcForm.querySelectorAll('.p2-check-item select[name="result"]')];
        const checklist = labels.map((input, index) => ({ label: input.value.trim(), result: results[index]?.value })).filter(item => item.label);
        const outcome = data.get('outcome').toString();
        const reason = data.get('reason')?.toString().trim() || null;
        if (!checklist.length) throw new Error('Add at least one checklist item.');
        if (outcome !== 'passed' && !reason) throw new Error('Add a reason for a failed or review result.');
        const { error } = await supabase.rpc('submit_qc_review', { p_case_id: data.get('case_id'), p_outcome: outcome, p_checklist_snapshot: checklist, p_reason: reason });
        if (error) throw error;
        successMessage = 'QC review saved';
      }
      if (dispatchForm) {
        const data = new FormData(dispatchForm);
        const caseIds = data.getAll('case_ids').map(String);
        if (!caseIds.length) throw new Error('Select at least one QC-cleared case.');
        const { error } = await supabase.rpc('create_dispatch', {
          p_dispatch_ref: data.get('dispatch_ref'), p_destination: data.get('destination'), p_method: data.get('method'),
          p_courier_name: data.get('courier_name') || null, p_case_ids: caseIds,
        });
        if (error) throw error;
        successMessage = 'Dispatch run created';
      }
      await refresh();
      showMessage(successMessage);
    } catch (error) {
      showMessage(error.message || 'Could not save. Please retry.', true);
      if (submitButton?.isConnected) submitButton.disabled = false;
    }
  });
  root.addEventListener('input', event => {
    if (document.body.dataset.route !== 'production' || event.target.id !== 'p2-case-search') return;
    caseSearch = event.target.value;
    casePage = 1;
    paintCaseList();
  });
  root.addEventListener('change', event => {
    if (document.body.dataset.route !== 'production') return;
    if (event.target.id === 'p2-case-filter') {
      caseFilter = event.target.value;
      casePage = 1;
      paintCaseList();
      return;
    }
    if (event.target.name === 'outcome') {
      const reason = document.querySelector('#p2-qc-form [name="reason"]');
      if (reason) reason.required = event.target.value !== 'passed';
    }
  });
}

export { wireProduction };
