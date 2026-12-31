import { supabase } from '../supabase.js?v=20261212-ui';
import { renderProduction as renderProductionDetail, wireProduction as wireProductionDetail } from './production.js?v=20261220-qc-bulk-review';
import { showConfirm, showPrompt } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { notify } from '../ui-feedback.js?v=20261220-onyx-dismiss';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const statusText = value => String(value || '').replaceAll('-', ' ').replace(/\b\w/g, char => char.toUpperCase());
const archSummary = item => [({ upper: 'Upper / maxillary', lower: 'Lower / mandibular', both: 'Both arches', 'not-applicable': 'Not applicable' })[item.arch] || '', (item.tooth_units || []).join(', ')].filter(Boolean).join(' · ');
const dateText = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';
const currentRole = () => document.body.dataset.role || '';
const canStartWork = () => ['tech', 'admin', 'management'].includes(currentRole());
const canReviewQc = () => ['admin', 'management'].includes(currentRole());
const canResolveDelivery = () => ['admin', 'management', 'reception', 'dispatcher'].includes(currentRole());
const STAGES = [
  { key: 'to-start', title: 'To start', statuses: ['in-queue','received','returned'], empty: 'New cases appear here when intake is complete.' },
  { key: 'in-production', title: 'In production', statuses: ['in-production'], empty: 'Cases appear here when production starts.' },
  { key: 'quality-check', title: 'Quality check', statuses: ['quality-check'], empty: 'Cases appear here when they are sent for review.' },
];
let cases = [];
let latestReviews = new Map();
let productionTasks = [];
let technicians = [];
let currentUserId = null;
let boardView = 'board';
let search = '';
let selectedStage = 'to-start';
const selectedCaseIds = new Set();
const BULK_SELECTION_LIMIT = 100;
let openInspectorCaseId = null;

async function loadCases() {
  const rows = [];
  for (let page = 0; ; page += 1) {
    const { data, error } = await supabase.from('cases')
      .select('id,received_date,doctor_name,patient_identifier,delivery_date,status,arch,tooth_units,tray_id,dispatch_trays(tray_code),updated_at,case_stages(id,case_type,label,quantity,unit_price,amount)')
      .order('delivery_date', { ascending: true, nullsFirst: false }).order('id', { ascending: true })
      .range(page * 1000, (page + 1) * 1000 - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  cases = rows;
  const { data: reviews, error: reviewError } = await supabase.from('qc_reviews')
    .select('id,case_id,outcome,reason,checklist_snapshot,reviewed_at,reviewer_id')
    .order('reviewed_at', { ascending: false }).order('id', { ascending: false }).limit(5000);
  if (reviewError) throw reviewError;
  latestReviews = new Map();
  for (const review of reviews || []) if (!latestReviews.has(review.case_id)) latestReviews.set(review.case_id, review);
  const [userResult, taskResult] = await Promise.all([
    supabase.auth.getUser(),
    supabase.from('production_tasks').select('id,case_id,title,instructions,position,status,assigned_to,blocked_reason,started_at,completed_at,created_at').order('position').order('created_at').limit(5000),
  ]);
  if (taskResult.error) throw taskResult.error;
  currentUserId = userResult.data?.user?.id || null;
  productionTasks = taskResult.data || [];
  technicians = [];
  if (['admin', 'management', 'reception'].includes(currentRole())) {
    const { data, error } = await supabase.rpc('list_production_technicians');
    if (error) throw error;
    technicians = data || [];
  }
}

async function loadTechnicianWork() {
  const [userResult, workResult] = await Promise.all([
    supabase.auth.getUser(),
    supabase.rpc('get_my_production_work'),
  ]);
  if (workResult.error) throw workResult.error;
  currentUserId = userResult.data?.user?.id || null;
  productionTasks = (workResult.data || []).map(row => ({
    id: row.task_id, case_id: row.case_id, title: row.title, instructions: row.instructions,
    position: row.task_position, status: row.task_status, assigned_to: row.assigned_to,
    blocked_reason: row.blocked_reason, started_at: row.started_at,
    completed_at: row.completed_at, created_at: row.created_at,
  }));
  const casesById = new Map();
  for (const row of workResult.data || []) {
    if (!casesById.has(row.case_id)) casesById.set(row.case_id, {
      id: row.case_id, doctor_name: row.doctor_name, patient_identifier: row.patient_identifier,
      delivery_date: row.delivery_date, arch: row.arch, tooth_units: row.tooth_units || [], case_stages: row.case_stages || [],
    });
  }
  cases = [...casesById.values()];
  latestReviews = new Map();
  technicians = [];
}

function dueInfo(value) {
  if (!value) return { label: 'No due date', className: 'is-no-date' };
  const today = new Date(); today.setHours(0,0,0,0);
  const due = new Date(`${value}T00:00:00`);
  const days = Math.round((due - today) / 86400000);
  if (days < 0) return { label: `Overdue ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'}`, className: 'is-overdue' };
  if (days === 0) return { label: 'Due today', className: 'is-today' };
  if (days === 1) return { label: 'Due tomorrow', className: 'is-upcoming' };
  return { label: `Due in ${days} days`, className: 'is-upcoming' };
}

function matchesSearch(item) {
  if (!search.trim()) return true;
  const query = search.trim().toLowerCase();
  const work = (item.case_stages || []).map(stage => `${stage.case_type || ''} ${stage.label || ''}`).join(' ');
  const archUnits = [item.arch, ...(item.tooth_units || [])].join(' ');
  return [item.doctor_name, item.patient_identifier, item.status, item.dispatch_trays?.tray_code, work, archUnits].some(value => String(value || '').toLowerCase().includes(query));
}

function caseAction(item) {
  if (['in-queue','received'].includes(item.status) && canStartWork()) return `<button type="button" class="prod-action prod-action-primary" data-case-status="in-production" data-case-id="${esc(item.id)}">Start production</button>`;
  if (item.status === 'returned' && canStartWork()) return `<button type="button" class="prod-action prod-action-primary" data-case-status="in-production" data-case-id="${esc(item.id)}">Return to production</button>`;
  if (item.status === 'delivery-failed' && canResolveDelivery()) return `<button type="button" class="prod-action prod-action-secondary" data-case-status="returned" data-case-id="${esc(item.id)}">Mark returned</button>`;
  if (item.status === 'in-production' && canStartWork()) return `<button type="button" class="prod-action prod-action-primary" data-case-status="quality-check" data-case-id="${esc(item.id)}">Send to quality check</button>`;
  // A case that fails review has to go back to the bench; without this it could
  // only ever be passed or left sitting in Quality check.
  if (item.status === 'quality-check' && canReviewQc()) return `<button type="button" class="prod-action prod-action-secondary" data-qc-return-case="${esc(item.id)}">Return to production</button>`;
  return '';
}

function isBulkSelectable(item) { return canStartWork() && ['in-queue', 'received', 'returned', 'in-production'].includes(item.status); }
function isQcSelectable(item) { return canReviewQc() && item.status === 'quality-check'; }
function matchingBulkCases() {
  if (selectedStage === 'quality-check') return visibleCases().filter(isQcSelectable);
  const stage = STAGES.find(item => item.key === selectedStage);
  return visibleCases().filter(isBulkSelectable).filter(item => !stage || stage.statuses.includes(item.status));
}
function selectedBulkCases() { return cases.filter(item => selectedCaseIds.has(item.id) && isBulkSelectable(item)); }
function selectedQcCases() { return cases.filter(item => selectedCaseIds.has(item.id) && isQcSelectable(item)); }

function renderBulkActions() {
  if (selectedStage === 'quality-check') {
    if (!canReviewQc()) return '';
    const matching = matchingBulkCases();
    const eligible = matching.slice(0, BULK_SELECTION_LIMIT);
    const selected = selectedQcCases();
    const allSelected = eligible.length > 0 && eligible.every(item => selectedCaseIds.has(item.id));
    if (!matching.length && !selected.length) return '';
    return `<section class="prod-bulk-bar prod-qc-bulk-bar" aria-label="Bulk quality check"><div class="prod-bulk-selection"><button type="button" class="prod-bulk-select-all" data-bulk-select-all>${allSelected ? 'Clear selection' : matching.length > BULK_SELECTION_LIMIT ? `Select first ${BULK_SELECTION_LIMIT} cases (${matching.length} total)` : `Select all cases (${eligible.length})`}</button><span>${selected.length} selected</span></div><div class="prod-bulk-buttons"><button type="button" class="prod-action prod-action-primary" data-qc-bulk-pass ${selected.length ? '' : 'disabled'}>Pass${selected.length ? ` (${selected.length})` : ''}</button><button type="button" class="prod-action prod-action-secondary" data-qc-bulk-review ${selected.length ? '' : 'disabled'}>Review / reject${selected.length ? ` (${selected.length})` : ''}</button><button type="button" class="prod-action prod-action-secondary" data-qc-bulk-return ${selected.length ? '' : 'disabled'}>Return to production${selected.length ? ` (${selected.length})` : ''}</button></div></section>`;
  }
  if (!canStartWork()) return '';
  const matching = matchingBulkCases();
  const eligible = matching.slice(0, BULK_SELECTION_LIMIT);
  const selected = selectedBulkCases();
  const toStart = selected.filter(item => ['in-queue','received','returned'].includes(item.status));
  const toQc = selected.filter(item => item.status === 'in-production');
  const allSelected = eligible.length > 0 && eligible.every(item => selectedCaseIds.has(item.id));
  if (!eligible.length && !selected.length) return '';
  return `<section class="prod-bulk-bar" aria-label="Select and update multiple cases"><div class="prod-bulk-selection"><button type="button" class="prod-bulk-select-all" data-bulk-select-all>${allSelected ? 'Clear matching selection' : matching.length > BULK_SELECTION_LIMIT ? `Select first ${BULK_SELECTION_LIMIT} matching (${matching.length} total)` : `Select all matching (${eligible.length})`}</button><span>${selected.length} selected</span></div><div class="prod-bulk-buttons">${toStart.length ? `<button type="button" class="prod-action prod-action-primary" data-bulk-status="in-production">Start production (${toStart.length})</button>` : ''}${toQc.length ? `<button type="button" class="prod-action prod-action-primary" data-bulk-status="quality-check">Send to quality check (${toQc.length})</button>` : ''}${selectedCaseIds.size ? '<button type="button" class="prod-action prod-action-secondary" data-bulk-clear>Clear selection</button>' : ''}</div></section>`;
}

function tasksForCase(caseId) { return productionTasks.filter(task => task.case_id === caseId); }
function assignmentControl(item) {
  if (!['admin', 'management', 'reception'].includes(currentRole()) || !['received','in-production','returned'].includes(item.status)) return '';
  const taskRows = tasksForCase(item.id).filter(task => task.status !== 'completed');
  const assigned = taskRows[0]?.assigned_to || '';
  return `<div class="prod-assignment"><label><span>Technician</span><select data-assignee-case="${esc(item.id)}"><option value="">Unassigned</option>${technicians.map(tech => `<option value="${esc(tech.id)}" ${assigned === tech.id ? 'selected' : ''}>${esc(tech.name)}</option>`).join('')}</select></label><button type="button" class="prod-action prod-action-secondary" data-assign-case="${esc(item.id)}">${taskRows.length ? 'Assign work' : 'Create & assign task'}</button></div>`;
}
function renderMyWork() {
  const mine = productionTasks.filter(task => task.assigned_to === currentUserId && task.status !== 'completed');
  const rows = [...mine].sort((a,b) => (a.status === 'blocked' ? -1 : 0) - (b.status === 'blocked' ? -1 : 0) || a.created_at.localeCompare(b.created_at));
  const caseById = new Map(cases.map(item => [item.id, item]));
  return `<section class="prod-my-work"><header><div><span class="page-kicker">MY WORK</span><h2>Your assigned production tasks</h2><p>Update progress on tasks assigned to you. Blocked work stays visible until it is resolved.</p></div><span class="prod-lane-count">${rows.length}</span></header><div class="prod-my-work-list">${rows.map(task => { const item = caseById.get(task.case_id); const next = task.status === 'pending' || task.status === 'blocked' ? 'in-progress' : 'completed'; return `<article class="prod-my-task"><div><span class="prod-case-status ${task.status === 'blocked' ? 'is-blocked' : ''}">${esc(statusText(task.status))}</span><h3>${esc(task.title)}</h3><p>${esc(item?.doctor_name || 'Clinic')} · ${esc(item?.patient_identifier || `Case ${task.case_id.slice(0,8)}`)}</p>${archSummary(item) ? `<p class="prod-case-arch-units">${esc(archSummary(item))}</p>` : ''}${task.blocked_reason ? `<p class="prod-task-reason">${esc(task.blocked_reason)}</p>` : ''}<small>${esc((item?.case_stages || []).map(stage => stage.case_type || stage.label).filter(Boolean).join(' · ') || 'Production work')} · Due ${esc(dateText(item?.delivery_date))}</small></div><div class="prod-my-task-actions">${currentRole() === 'tech' ? '' : `<a class="prod-action prod-action-secondary" href="#/production?case=${encodeURIComponent(task.case_id)}">Case details</a>`}${task.status === 'pending' ? `<button class="prod-action prod-action-primary" data-my-task-status="in-progress" data-task-id="${esc(task.id)}">Start task</button>` : ''}${task.status === 'in-progress' ? `<button class="prod-action prod-action-secondary" data-my-task-block="${esc(task.id)}">Block</button><button class="prod-action prod-action-primary" data-my-task-status="completed" data-task-id="${esc(task.id)}">Complete</button>` : ''}${task.status === 'blocked' ? `<button class="prod-action prod-action-secondary" data-my-task-status="in-progress" data-task-id="${esc(task.id)}">Resume</button>` : ''}</div></article>`; }).join('') || '<div class="prod-lane-empty"><b>No assigned tasks waiting</b><span>When a production lead assigns work to you, it will appear here.</span></div>'}</div></section>`;
}

function renderCaseCard(item) {
  const due = dueInfo(item.delivery_date);
  const review = latestReviews.get(item.id);
  const stageText = (item.case_stages || []).map(stage => {
    const label = stage.case_type || stage.label || 'Work';
    return `${label}${Number(stage.quantity) > 1 ? ` ×${Number(stage.quantity)}` : ''}`;
  }).filter(Boolean);
  const isOverride = review?.outcome === 'overridden';
  const canOverride = canReviewQc() && item.status === 'in-production';
  const qcFailed = review?.outcome === 'failed';
  const failedChecks = (review?.checklist_snapshot || []).filter(check => check.result === 'fail').map(check => check.label);
  const needsReview = review?.outcome === 'requires-review';
  return `<article class="prod-case-card ${selectedCaseIds.has(item.id) ? 'is-selected' : ''}">
    <header><span class="prod-case-status">${esc(statusText(item.status))}</span><span class="prod-due ${due.className}">${esc(due.label)}</span></header>
    <h4>${esc(item.doctor_name || 'Clinic not recorded')}</h4>
    <p class="prod-case-reference">${esc(item.patient_identifier || `Case ${String(item.id).slice(0,8)}`)}</p>
    ${item.dispatch_trays?.tray_code ? `<p class="prod-case-reference prod-tray-number">Tray ${esc(item.dispatch_trays.tray_code)}</p>` : ''}
    ${archSummary(item) ? `<p class="prod-case-arch-units">${esc(archSummary(item))}</p>` : ''}
    ${stageText.length ? `<div class="prod-work-types">${stageText.slice(0,3).map(label => `<span>${esc(label)}</span>`).join('')}${stageText.length > 3 ? `<span>+${stageText.length - 3} more</span>` : ''}</div>` : '<p class="prod-case-reference">No work type listed</p>'}
    <div class="prod-case-foot"><span>Received ${esc(dateText(item.received_date))}</span>${review ? `<span class="prod-qc-state ${isOverride ? 'is-override' : review.outcome === 'passed' ? 'is-passed' : review.outcome === 'failed' ? 'is-failed' : 'is-review'}">QC ${esc(statusText(review.outcome))}</span>` : ''}</div>
    ${isOverride && review.reason ? `<p class="prod-override-reason">Override reason: ${esc(review.reason)}</p>` : ''}
    ${qcFailed ? `<p class="prod-case-alert">Held for correction${failedChecks.length ? ` · Failed checks: ${esc(failedChecks.join(', '))}` : ''}${review.reason ? ` · ${esc(review.reason)}` : ''}</p>` : ''}
    ${needsReview ? `<p class="prod-case-alert">Last QC review needs another look${review.reason ? `: ${esc(review.reason)}` : '.'}</p>` : ''}
    ${item.status === 'delivery-failed' ? '<p class="prod-case-alert">Delivery failed. Check the dispatch record before returning this case to production.</p>' : ''}
    ${isBulkSelectable(item) || isQcSelectable(item) ? `<label class="prod-case-select"><input type="checkbox" data-bulk-case-id="${esc(item.id)}" ${selectedCaseIds.has(item.id) ? 'checked' : ''}/><span>${isQcSelectable(item) ? 'Select for quality check' : 'Select for batch update'}</span></label>` : ''}
    <div class="prod-card-actions"><a class="prod-action prod-action-secondary" data-case-inspector="${esc(item.id)}" href="#/production?case=${encodeURIComponent(item.id)}">View case <span aria-hidden="true">→</span></a>${caseAction(item)}${canOverride ? `<button type="button" class="prod-action prod-action-override" data-qc-override="${esc(item.id)}">Override QC &amp; mark ready</button>` : ''}${assignmentControl(item)}</div>
  </article>`;
}

function visibleCases() { return cases.filter(matchesSearch); }
function stageCases(stage) {
  return visibleCases().filter(item => stage.statuses.includes(item.status)).sort((a,b) => {
    if (!a.delivery_date) return 1;
    if (!b.delivery_date) return -1;
    return a.delivery_date.localeCompare(b.delivery_date);
  });
}

function renderStage(stage) {
  const rows = stageCases(stage);
  const help = stage.key === 'to-start' ? 'Intake is complete. Start production directly from any waiting case.' : stage.key === 'in-production' ? 'Active work, ready to send for a quality check.' : 'Review finished work. Issues stay held here with the recorded reason until they are resolved and checked again.';
  return `<section class="prod-lane" data-stage="${stage.key}"><header class="prod-lane-heading"><div><h2>${stage.title}</h2><p>${help}</p></div><span class="prod-lane-count">${rows.length}</span></header><div class="prod-lane-cases">${rows.map(renderCaseCard).join('') || `<div class="prod-lane-empty"><b>Nothing waiting here</b><span>${stage.empty}</span></div>`}</div></section>`;
}

function qcReviewIds() {
  const raw = new URLSearchParams(window.location.hash.split('?')[1] || '').get('qc-review') || '';
  return [...new Set(raw.split(',').map(value => value.trim()).filter(Boolean))];
}
function isQcIssueReviewRoute() { return new URLSearchParams(window.location.hash.split('?')[1] || '').has('qc-review'); }
function renderQcIssueReviewPage() {
  const ids = qcReviewIds();
  const rows = ids.map(id => cases.find(item => item.id === id && item.status === 'quality-check')).filter(Boolean);
  if (!canReviewQc()) return '<section class="prod-board-page"><p class="prod-qc-issue-error">Quality review access is limited to authorized reviewers.</p><a class="prod-action prod-action-secondary" href="#/production?stage=quality-check">Back to Quality check</a></section>';
  if (!rows.length || rows.length !== ids.length) return `<section class="prod-board-page"><a class="prod-qc-back" href="#/production?stage=quality-check">← Back to Quality check</a><h1>Cases no longer available for review</h1><p class="prod-qc-help">Refresh the Quality check queue and select the cases that still need a review.</p></section>`;
  return `<section class="prod-board-page prod-qc-issue-page"><div class="prod-board-header"><div><span class="page-kicker">QUALITY CHECK / REVIEW</span><h1>Record an issue</h1><p>Write one issue note for this group. It is saved separately in every case’s QC history so each case remains traceable.</p></div></div><form id="prod-qc-issues-form"><label class="prod-qc-field prod-qc-shared-note"><span>What is wrong? <small>(saved to every selected case)</small></span><textarea name="issue_summary" rows="3" maxlength="1000" placeholder="Describe the issue and what needs correction" required></textarea></label><div class="prod-qc-issue-list">${rows.map(item => `<article class="prod-qc-issue-card"><input type="hidden" name="case_id" value="${esc(item.id)}"/><header><div><span class="prod-case-status">${esc(item.dispatch_trays?.tray_code ? `Tray ${item.dispatch_trays.tray_code}` : 'Quality check')}</span><h2>${esc(item.doctor_name || 'Clinic not recorded')}</h2><p>${esc(item.patient_identifier || `Case ${item.id.slice(0,8)}`)}${archSummary(item) ? ` · ${esc(archSummary(item))}` : ''}</p><small>${esc((item.case_stages || []).map(stage => stage.case_type || stage.label).filter(Boolean).join(' · ') || 'No work type listed')}</small></div></header><label class="prod-qc-field"><span>Case-specific detail <small>(optional)</small></span><textarea data-qc-reason="${esc(item.id)}" rows="2" maxlength="300" placeholder="Add a detail unique to this case"></textarea></label></article>`).join('')}</div><p class="prod-qc-error" id="prod-qc-issues-error" role="alert" hidden></p><footer><a class="prod-action prod-action-secondary" data-qc-review-cancel href="#/production?stage=quality-check">Cancel</a><button type="submit" class="prod-action prod-action-primary">Reject ${rows.length} case${rows.length === 1 ? '' : 's'} and save notes</button></footer></form></section>`;
}

function renderAttention() {
  const rows = visibleCases().filter(item => item.status === 'delivery-failed');
  if (!rows.length) return '';
  return `<section class="prod-attention"><header><div><h2>Needs attention</h2><p>These deliveries need a decision before production continues.</p></div><span>${rows.length}</span></header><div>${rows.map(renderCaseCard).join('')}</div></section>`;
}

function renderHistory() {
  const history = visibleCases().filter(item => ['dispatched','delivered','complete'].includes(item.status));
  return `<details class="prod-history"><summary>Dispatched and completed cases <span>${history.length}</span></summary><div class="prod-history-list">${history.map(item => `<div><span><b>${esc(item.patient_identifier || item.doctor_name || 'Case')}</b><small>${esc(item.doctor_name || 'Clinic not recorded')} · ${esc(dateText(item.delivery_date))}</small></span><span class="prod-case-status">${esc(statusText(item.status))}</span></div>`).join('') || '<p class="prod-lane-empty">No dispatched or completed cases match this search.</p>'}</div></details>`;
}

const CASE_WORKFLOW_STEPS = ['Logged', 'Received', 'Production', 'Quality check', 'Ready to dispatch', 'Dispatched', 'Delivered', 'Complete'];
const caseWorkflowIndex = status => ({ 'in-queue': 0, received: 1, 'in-production': 2, returned: 2, 'quality-check': 3, 'ready-for-dispatch': 4, dispatched: 5, 'delivery-failed': 5, delivered: 6, complete: 7 }[status] ?? 0);
function renderCaseInspector() {
  const item = cases.find(row => row.id === openInspectorCaseId);
  if (!item) return '';
  const index = caseWorkflowIndex(item.status);
  const review = latestReviews.get(item.id);
  const stages = (item.case_stages || []).map(stage => `<li><span><b>${esc(stage.case_type || stage.label || 'Work')}</b><small>${esc(stage.label || '')}${Number(stage.quantity) > 1 ? ` · ×${Number(stage.quantity)}` : ''}</small></span></li>`).join('');
  return `<div class="prod-case-inspector-backdrop" data-case-inspector-backdrop><aside class="prod-case-inspector" role="dialog" aria-modal="true" aria-labelledby="prod-inspector-title"><header class="prod-case-inspector-head"><div><span class="prod-case-inspector-kicker">CASE · ${esc(dateText(item.received_date))}</span><h2 id="prod-inspector-title">${esc(item.doctor_name || 'Clinic not recorded')}</h2><p>${esc(item.patient_identifier || `Case ${String(item.id).slice(0,8)}`)}${item.dispatch_trays?.tray_code ? ` · Tray ${esc(item.dispatch_trays.tray_code)}` : ''}</p></div><button type="button" class="prod-case-inspector-close" data-close-case-inspector aria-label="Close case details" title="Close case details"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#close"/></svg></button></header><div class="prod-case-inspector-scroll"><div class="prod-case-inspector-badges"><span class="prod-case-status">${esc(statusText(item.status))}</span><span class="prod-due ${dueInfo(item.delivery_date).className}">${esc(dueInfo(item.delivery_date).label)}</span></div><section class="prod-inspector-section"><header><div><h3>Case progress</h3><p>Current stage is highlighted.</p></div></header>${item.status === 'returned' || item.status === 'delivery-failed' ? `<p class="prod-inspector-exception">${item.status === 'returned' ? 'Returned to production' : 'Delivery needs attention'} · ${esc(statusText(item.status))}</p>` : ''}<ol class="prod-inspector-workflow">${CASE_WORKFLOW_STEPS.map((label, step) => { const state = step < index ? 'is-complete' : step === index ? 'is-current' : 'is-upcoming'; return `<li class="${state}" ${step === index ? 'aria-current="step"' : ''}><span class="prod-inspector-check" aria-hidden="true">${step < index ? '<svg viewBox="0 0 24 24"><use href="/assets/icons/onyx.svg#check"/></svg>' : step === index ? '<i></i>' : ''}</span><span><b>${label}</b><small>${step < index ? 'Complete' : step === index ? 'Current stage' : 'Not reached'}</small></span></li>`; }).join('')}</ol></section><section class="prod-inspector-section"><header><div><h3>Case details</h3><p>Intake and promised delivery</p></div></header><dl class="prod-inspector-facts"><div><dt>Doctor / clinic</dt><dd>${esc(item.doctor_name || '—')}</dd></div><div><dt>Patient reference</dt><dd>${esc(item.patient_identifier || '—')}</dd></div><div><dt>Received</dt><dd>${esc(dateText(item.received_date))}</dd></div><div><dt>Delivery due</dt><dd>${esc(dateText(item.delivery_date))}</dd></div><div><dt>Arch / tooth units</dt><dd>${esc(archSummary(item) || '—')}</dd></div></dl></section><section class="prod-inspector-section"><header><div><h3>Work stages</h3><p>Requested for this case</p></div></header><ul class="prod-inspector-work">${stages || '<li><span><b>No work stages listed</b></span></li>'}</ul></section><section class="prod-inspector-section"><header><div><h3>Quality check</h3><p>${review ? `Latest review · ${esc(statusText(review.outcome))}` : 'No review recorded yet'}</p></div></header>${review?.reason ? `<p class="prod-inspector-review-note">${esc(review.reason)}</p>` : '<p class="prod-inspector-empty">Review notes will appear here after a QC decision.</p>'}</section><footer class="prod-case-inspector-actions"><a class="prod-action prod-action-primary" href="#/production?case=${encodeURIComponent(item.id)}">Open full case record <span aria-hidden="true">→</span></a><button type="button" class="prod-action prod-action-secondary" data-close-case-inspector>Close</button></footer></div></aside></div>`;
}

function renderBoard() {
  if (isQcIssueReviewRoute()) return renderQcIssueReviewPage();
  return `<section class="prod-board-page">
    <header class="prod-board-header"><div><span class="page-kicker">WORKFLOW / PRODUCTION</span><h1>${currentRole() === 'tech' ? 'My production work' : 'Production board'}</h1><p>${currentRole() === 'tech' ? 'Start assigned tasks and update only your own production work.' : 'Move through waiting work, active production, and quality check. Intake already confirms receipt.'}</p></div><div class="prod-header-actions">${['admin','management'].includes(currentRole()) ? `<div class="prod-view-switch"><button type="button" data-board-view="board" aria-pressed="${boardView === 'board'}">Production board</button><button type="button" data-board-view="mine" aria-pressed="${boardView === 'mine'}">My work</button></div>` : ''}</div></header>
    ${boardView === 'mine' ? renderMyWork() : `<div class="prod-board-controls"><label><span class="sr-only">Search production cases</span><input id="prod-search" type="search" value="${esc(search)}" placeholder="Search tray, clinic, case reference, tooth, or work type"/></label></div>
    ${renderBulkActions()}
    ${renderAttention()}
    <main class="prod-stage-content" id="prod-stage-content">${renderStage(STAGES.find(stage => stage.key === selectedStage) || STAGES[0])}</main>
    ${renderHistory()}
`}
    ${renderCaseInspector()}
  </section>`;
}

function isCaseDetailRoute() {
  if (currentRole() === 'tech') return false;
  return new URLSearchParams(window.location.hash.split('?')[1] || '').has('case');
}

export async function renderProductionBoard() {
  if (isCaseDetailRoute()) return renderProductionDetail();
  const routeParams = new URLSearchParams(window.location.hash.split('?')[1] || '');
  const requestedStage = routeParams.get('stage') || (routeParams.has('qc-review') ? 'quality-check' : 'to-start');
  if (STAGES.some(stage => stage.key === requestedStage) && selectedStage !== requestedStage) selectedCaseIds.clear();
  if (STAGES.some(stage => stage.key === requestedStage)) selectedStage = requestedStage;
  if (currentRole() === 'tech') {
    boardView = 'mine';
    await loadTechnicianWork();
  } else {
    await loadCases();
  }
  return renderBoard();
}

function paintBoard() {
  const root = document.getElementById('app');
  const host = root?.querySelector('.prod-board-page');
  if (!host) return;
  const template = document.createElement('template');
  template.innerHTML = renderBoard();
  host.replaceWith(template.content.firstElementChild);
}

async function updateStatus(button) {
  button.disabled = true;
  const { error } = await supabase.from('cases').update({ status: button.dataset.caseStatus }).eq('id', button.dataset.caseId);
  if (error) { button.disabled = false; notify(error.message || 'Could not update this case.', { type: 'error' }); return; }
  notify(({ received: 'Case received', 'in-production': 'Production started', 'quality-check': 'Case sent to quality check' })[button.dataset.caseStatus] || 'Case updated');
  await renderProductionBoard().then(html => { const root = document.getElementById('app'); if (root && document.body.dataset.route === 'production') root.innerHTML = html; });
  window.dispatchEvent(new Event('carnix:data-changed'));
}

async function updateBulkStatus(button) {
  const status = button.dataset.bulkStatus;
  const selected = selectedBulkCases().filter(item => status === 'in-production' ? ['in-queue','received','returned'].includes(item.status) : item.status === 'in-production');
  const ids = selected.map(item => item.id);
  if (!ids.length) { notify('Select cases that can move to this stage first.', { type: 'error' }); return; }
  button.disabled = true;
  const { data, error } = await supabase.rpc('update_production_status_bulk', { p_case_ids: ids, p_status: status });
  if (error) { button.disabled = false; notify(error.message || 'The selected cases could not be updated.', { type: 'error' }); return; }
  selectedCaseIds.clear();
  notify(`${Number(data) || ids.length} case${ids.length === 1 ? '' : 's'} ${status === 'in-production' ? 'started in production' : 'sent to quality check'}.`);
  await loadCases();
  const root = document.getElementById('app');
  if (root && document.body.dataset.route === 'production') root.innerHTML = renderBoard();
  window.dispatchEvent(new Event('carnix:data-changed'));
}

async function returnCasesToProduction(ids, button) {
  if (!ids.length) { notify('Select the cases to return first.', { type: 'error' }); return; }
  const confirmed = await showConfirm(
    `Return ${ids.length} case${ids.length === 1 ? '' : 's'} to production for more work? The QC review stays in the history.`,
    { title: 'Return to production', confirmLabel: 'Return to production' },
  );
  if (!confirmed) return;
  if (button) button.disabled = true;
  const { data, error } = await supabase.rpc('update_production_status_bulk', { p_case_ids: ids, p_status: 'in-production' });
  if (error) { if (button) button.disabled = false; notify(error.message || 'Could not return the selected cases.', { type: 'error' }); return; }
  selectedCaseIds.clear();
  notify(`${Number(data) || ids.length} case${ids.length === 1 ? '' : 's'} returned to production.`);
  await loadCases();
  const root = document.getElementById('app');
  if (root && document.body.dataset.route === 'production') root.innerHTML = renderBoard();
  window.dispatchEvent(new Event('carnix:data-changed'));
}

async function returnQcToProduction(button) {
  await returnCasesToProduction(selectedQcCases().map(item => item.id), button);
}

async function passSelectedQc(button) {
  const rows = selectedQcCases();
  const ids = rows.map(item => item.id);
  if (!ids.length) return;
  button.disabled = true;
  const { data, error } = await supabase.rpc('submit_qc_pass_bulk', { p_case_ids: ids });
  if (error) { button.disabled = false; notify(error.message || 'Could not pass the selected cases.', { type: 'error' }); return; }
  selectedCaseIds.clear();
  notify(`${Number(data) || ids.length} case${ids.length === 1 ? '' : 's'} passed QC and moved to dispatch.`);
  await loadCases();
  const root = document.getElementById('app');
  if (root && document.body.dataset.route === 'production') root.innerHTML = renderBoard();
  window.dispatchEvent(new Event('carnix:data-changed'));
}

async function submitQcIssueNotes(form) {
  const ids = [...form.querySelectorAll('input[name="case_id"]')].map(input => input.value);
  const summary = form.elements.issue_summary.value.trim();
  if (!ids.length || !summary) throw new Error('Describe the issue before rejecting these cases.');
  const reasons = Object.fromEntries(ids.map(id => {
    const additional = form.querySelector(`[data-qc-reason="${CSS.escape(id)}"]`)?.value.trim() || '';
    return [id, additional ? `${summary} — ${additional}` : summary];
  }));
  if (Object.values(reasons).some(reason => reason.length > 1000)) throw new Error('Keep each issue note under 1000 characters.');
  const { error } = await supabase.rpc('submit_qc_issue_reviews', { p_case_ids: ids, p_reasons: reasons });
  if (error) throw error;
  selectedCaseIds.clear();
  notify(`${ids.length} case${ids.length === 1 ? '' : 's'} rejected. Notes saved to each case and held in Quality check.`);
  window.location.hash = '#/production?stage=quality-check';
}

async function overrideQc(button) {
  const item = cases.find(row => row.id === button.dataset.qcOverride);
  if (!item) { notify('Case not found. Refresh and try again.', { type: 'error' }); return; }
  if (!await showConfirm('This releases the case without a standard QC pass. The override and your reason will be recorded.', { title: 'Confirm QC override', confirmLabel: 'Continue', danger: true })) return;
  const reason = await showPrompt('Explain why this case is being released without the standard QC pass. This note will be saved in the case history.', { title: 'Admin/Management QC override', placeholder: 'Reason for override (at least 10 characters)', confirmLabel: 'Override and mark ready' });
  if (!reason?.trim()) return;
  button.disabled = true;
  const { error } = await supabase.rpc('override_qc_review', { p_case_id: item.id, p_reason: reason.trim() });
  if (error) { button.disabled = false; notify(error.message || 'Could not record the QC override.', { type: 'error' }); return; }
  notify('QC override recorded. Case is ready for dispatch.');
  const html = await renderProductionBoard();
  const root = document.getElementById('app');
  if (root && document.body.dataset.route === 'production') root.innerHTML = html;
}

export function wireProductionBoard() {
  if (isCaseDetailRoute()) { wireProductionDetail(); return; }
  const root = document.getElementById('app');
  if (!root || root.dataset.productionBoardWired) return;
  root.dataset.productionBoardWired = 'true';
  root.addEventListener('input', event => {
    if (event.target.id !== 'prod-search') return;
    search = event.target.value;
    const cursor = event.target.selectionStart;
    paintBoard();
    const input = document.getElementById('prod-search');
    input?.focus();
    if (input && cursor != null) input.setSelectionRange(cursor,cursor);
  });
  root.addEventListener('change', event => {
    const selectCase = event.target.closest('[data-bulk-case-id]');
    if (selectCase) {
      if (selectCase.checked && !selectedCaseIds.has(selectCase.dataset.bulkCaseId) && selectedCaseIds.size >= BULK_SELECTION_LIMIT) {
        selectCase.checked = false;
        notify(`Select up to ${BULK_SELECTION_LIMIT} cases at a time.`, { type: 'error' });
        return;
      }
      if (selectCase.checked) selectedCaseIds.add(selectCase.dataset.bulkCaseId);
      else selectedCaseIds.delete(selectCase.dataset.bulkCaseId);
      paintBoard();
      return;
    }

  });
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && openInspectorCaseId) { openInspectorCaseId = null; paintBoard(); }
  });
  root.addEventListener('click', async event => {
    const closeInspector = event.target.closest('[data-close-case-inspector]');
    if (closeInspector) { openInspectorCaseId = null; paintBoard(); return; }
    if (event.target.matches('[data-case-inspector-backdrop]')) { openInspectorCaseId = null; paintBoard(); return; }
    const inspectorLink = event.target.closest('[data-case-inspector]');
    if (inspectorLink) { event.preventDefault(); openInspectorCaseId = inspectorLink.dataset.caseInspector; paintBoard(); root.querySelector('[data-close-case-inspector]')?.focus(); return; }
    if (event.target.closest('[data-qc-review-cancel]')) selectedCaseIds.clear();
    const stageSelect = event.target.closest('[data-stage-select]');
    if (stageSelect) { selectedStage = stageSelect.dataset.stageSelect; selectedCaseIds.clear(); paintBoard(); return; }
    const selectAll = event.target.closest('[data-bulk-select-all]');
    if (selectAll) {
      const eligible = matchingBulkCases();
      const allSelected = eligible.length > 0 && eligible.every(item => selectedCaseIds.has(item.id));
      for (const item of eligible) allSelected ? selectedCaseIds.delete(item.id) : selectedCaseIds.add(item.id);
      paintBoard();
      return;
    }
    if (event.target.closest('[data-bulk-clear]')) { selectedCaseIds.clear(); paintBoard(); return; }
    const qcPass = event.target.closest('[data-qc-bulk-pass]');
    if (qcPass) { await passSelectedQc(qcPass); return; }
    const qcReview = event.target.closest('[data-qc-bulk-review]');
    if (qcReview) {
      const ids = selectedQcCases().map(item => item.id);
      if (ids.length) window.location.hash = `#/production?stage=quality-check&qc-review=${encodeURIComponent(ids.join(','))}`;
      return;
    }
    const bulkStatus = event.target.closest('[data-bulk-status]');
    if (bulkStatus) { await updateBulkStatus(bulkStatus); return; }
    const qcBulkReturn = event.target.closest('[data-qc-bulk-return]');
    if (qcBulkReturn) { await returnQcToProduction(qcBulkReturn); return; }
    const qcReturnCase = event.target.closest('[data-qc-return-case]');
    if (qcReturnCase) { await returnCasesToProduction([qcReturnCase.dataset.qcReturnCase], qcReturnCase); return; }
    const override = event.target.closest('[data-qc-override]');
    if (override) { await overrideQc(override); return; }
    const view = event.target.closest('[data-board-view]');
    if (view) { boardView = view.dataset.boardView; paintBoard(); return; }
    const assign = event.target.closest('[data-assign-case]');
    if (assign) {
      const select = root.querySelector(`[data-assignee-case="${CSS.escape(assign.dataset.assignCase)}"]`);
      if (!select?.value) { notify('Choose a technician first.', { type: 'error' }); return; }
      assign.disabled = true;
      const { error } = await supabase.rpc('assign_production_case', { p_case_id: assign.dataset.assignCase, p_technician_id: select.value });
      if (error) { assign.disabled = false; notify(error.message || 'Could not assign production work.', { type: 'error' }); return; }
      notify('Production work assigned.');
      await loadCases();
      paintBoard();
      return;
    }
    const blockedTask = event.target.closest('[data-my-task-block]');
    if (blockedTask) {
      const reason = await showPrompt('Add a short note explaining why this task is blocked.', { title: 'Block task', placeholder: 'Reason', confirmLabel: 'Save reason' });
      if (!reason?.trim()) return;
      blockedTask.disabled = true;
      const { error } = await supabase.from('production_tasks').update({ status: 'blocked', blocked_reason: reason.trim() }).eq('id', blockedTask.dataset.myTaskBlock);
      if (error) { blockedTask.disabled = false; notify(error.message || 'Could not block this task.', { type: 'error' }); return; }
      notify('Task blocked with a reason.');
      await loadCases(); paintBoard(); return;
    }
    const myTaskStatus = event.target.closest('[data-my-task-status]');
    if (myTaskStatus) {
      myTaskStatus.disabled = true;
      const { error } = await supabase.from('production_tasks').update({ status: myTaskStatus.dataset.myTaskStatus, blocked_reason: null }).eq('id', myTaskStatus.dataset.taskId);
      if (error) { myTaskStatus.disabled = false; notify(error.message || 'Could not update task.', { type: 'error' }); return; }
      notify(myTaskStatus.dataset.myTaskStatus === 'completed' ? 'Task completed.' : 'Task progress updated.');
      await loadCases(); paintBoard(); return;
    }
    const status = event.target.closest('[data-case-status]');
    if (status) { await updateStatus(status); return; }
  });

  root.addEventListener('submit', async event => {
    if (event.target.id === 'prod-qc-issues-form') {
      event.preventDefault();
      const form = event.target;
      const button = form.querySelector('[type="submit"]');
      const errorNode = document.getElementById('prod-qc-issues-error');
      button.disabled = true;
      if (errorNode) errorNode.hidden = true;
      try { await submitQcIssueNotes(form); }
      catch (error) {
        if (errorNode) { errorNode.textContent = error.message || 'Could not save the QC issue notes.'; errorNode.hidden = false; }
        button.disabled = false;
      }
      return;
    }

  });
}
