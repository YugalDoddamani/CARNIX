import { supabase } from '../supabase.js?v=20261212-ui';
import { renderProduction as renderProductionDetail, wireProduction as wireProductionDetail } from './production.js?v=20261212-case-arch-units';
import { showConfirm, showPrompt } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { notify } from '../ui-feedback.js?v=20261212-1';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const statusText = value => String(value || '').replaceAll('-', ' ').replace(/\b\w/g, char => char.toUpperCase());
const archSummary = item => [({ upper: 'Upper / maxillary', lower: 'Lower / mandibular', both: 'Both arches', 'not-applicable': 'Not applicable' })[item.arch] || '', (item.tooth_units || []).join(', ')].filter(Boolean).join(' · ');
const dateText = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';
const currentRole = () => document.body.dataset.role || '';
const canStartWork = () => ['tech', 'admin', 'management'].includes(currentRole());
const canReviewQc = () => ['admin', 'management'].includes(currentRole());
const canOpenDispatch = () => ['admin', 'management', 'dispatcher'].includes(currentRole());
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
let qcTemplates = [];
let currentUserId = null;
let boardView = 'board';
let search = '';
let selectedStage = 'to-start';
const selectedCaseIds = new Set();
const BULK_SELECTION_LIMIT = 100;

async function loadCases() {
  const rows = [];
  for (let page = 0; ; page += 1) {
    const { data, error } = await supabase.from('cases')
      .select('id,received_date,doctor_name,patient_identifier,delivery_date,status,arch,tooth_units,tray_id,dispatch_trays(tray_code),updated_at,case_stages(id,case_type,label,quantity)')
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
  qcTemplates = [];
  if (['admin', 'management'].includes(currentRole())) {
    const [technicianResult, templateResult] = await Promise.all([
      supabase.rpc('list_production_technicians'),
      supabase.rpc('list_qc_checklist_templates'),
    ]);
    if (technicianResult.error) throw technicianResult.error;
    if (templateResult.error) throw templateResult.error;
    technicians = technicianResult.data || [];
    qcTemplates = templateResult.data || [];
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
  qcTemplates = [];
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
  if (item.status === 'quality-check' && canReviewQc()) return `<button type="button" class="prod-action prod-action-primary" data-open-qc="${esc(item.id)}">Review quality</button>`;
  return '';
}

function isBulkSelectable(item) { return canStartWork() && ['in-queue', 'received', 'returned', 'in-production'].includes(item.status); }
function matchingBulkCases() {
  const stage = STAGES.find(item => item.key === selectedStage);
  return visibleCases().filter(isBulkSelectable).filter(item => !stage || stage.statuses.includes(item.status));
}
function selectedBulkCases() { return cases.filter(item => selectedCaseIds.has(item.id) && isBulkSelectable(item)); }

function renderBulkActions() {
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
  if (!['admin', 'management'].includes(currentRole()) || !['received','in-production','returned'].includes(item.status)) return '';
  const taskRows = tasksForCase(item.id).filter(task => task.status !== 'completed');
  const assigned = taskRows[0]?.assigned_to || '';
  return `<div class="prod-assignment"><label><span>Technician</span><select data-assignee-case="${esc(item.id)}"><option value="">Unassigned</option>${technicians.map(tech => `<option value="${esc(tech.id)}" ${assigned === tech.id ? 'selected' : ''}>${esc(tech.name)}</option>`).join('')}</select></label><button type="button" class="prod-action prod-action-secondary" data-assign-case="${esc(item.id)}">${taskRows.length ? 'Assign work' : 'Create & assign task'}</button></div>`;
}
function renderMyWork() {
  const mine = productionTasks.filter(task => task.assigned_to === currentUserId && task.status !== 'completed');
  const rows = [...mine].sort((a,b) => (a.status === 'blocked' ? -1 : 0) - (b.status === 'blocked' ? -1 : 0) || a.created_at.localeCompare(b.created_at));
  const caseById = new Map(cases.map(item => [item.id, item]));
  return `<section class="prod-my-work"><header><div><span class="page-kicker">MY WORK</span><h2>Your assigned production tasks</h2><p>Update progress on tasks assigned to you. Blocked work stays visible until it is resolved.</p></div><span class="prod-lane-count">${rows.length}</span></header><div class="prod-my-work-list">${rows.map(task => { const item = caseById.get(task.case_id); const next = task.status === 'pending' || task.status === 'blocked' ? 'in-progress' : 'completed'; return `<article class="prod-my-task"><div><span class="prod-case-status ${task.status === 'blocked' ? 'is-blocked' : ''}">${esc(statusText(task.status))}</span><h3>${esc(task.title)}</h3><p>${esc(item?.doctor_name || 'Clinic')} · ${esc(item?.patient_identifier || `Case ${task.case_id.slice(0,8)}`)}</p>${task.blocked_reason ? `<p class="prod-task-reason">${esc(task.blocked_reason)}</p>` : ''}<small>${esc((item?.case_stages || []).map(stage => stage.case_type || stage.label).filter(Boolean).join(' · ') || 'Production work')} · Due ${esc(dateText(item?.delivery_date))}</small></div><div class="prod-my-task-actions">${currentRole() === 'tech' ? '' : `<a class="prod-action prod-action-secondary" href="#/production?case=${encodeURIComponent(task.case_id)}">Case details</a>`}${task.status === 'pending' ? `<button class="prod-action prod-action-primary" data-my-task-status="in-progress" data-task-id="${esc(task.id)}">Start task</button>` : ''}${task.status === 'in-progress' ? `<button class="prod-action prod-action-secondary" data-my-task-block="${esc(task.id)}">Block</button><button class="prod-action prod-action-primary" data-my-task-status="completed" data-task-id="${esc(task.id)}">Complete</button>` : ''}${task.status === 'blocked' ? `<button class="prod-action prod-action-secondary" data-my-task-status="in-progress" data-task-id="${esc(task.id)}">Resume</button>` : ''}</div></article>`; }).join('') || '<div class="prod-lane-empty"><b>No assigned tasks waiting</b><span>When a production lead assigns work to you, it will appear here.</span></div>'}</div></section>`;
}

function renderCaseCard(item) {
  const due = dueInfo(item.delivery_date);
  const review = latestReviews.get(item.id);
  const stageText = (item.case_stages || []).map(stage => {
    const label = stage.case_type || stage.label || 'Work';
    return `${label}${Number(stage.quantity) > 1 ? ` ×${Number(stage.quantity)}` : ''}`;
  }).filter(Boolean);
  const isOverride = review?.outcome === 'overridden';
  const canOverride = canReviewQc() && ['in-production','quality-check'].includes(item.status);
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
    ${isBulkSelectable(item) ? `<label class="prod-case-select"><input type="checkbox" data-bulk-case-id="${esc(item.id)}" ${selectedCaseIds.has(item.id) ? 'checked' : ''}/><span>Select for batch update</span></label>` : ''}
    <div class="prod-card-actions"><a class="prod-action prod-action-secondary" href="#/production?case=${encodeURIComponent(item.id)}">Open case details <span aria-hidden="true">→</span></a>${caseAction(item)}${canOverride ? `<button type="button" class="prod-action prod-action-override" data-qc-override="${esc(item.id)}">Override QC &amp; mark ready</button>` : ''}${assignmentControl(item)}</div>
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

function renderStageNavigation() {
  const navStages = STAGES;
  const counts = {
    'to-start': cases.filter(item => ['in-queue','received','returned'].includes(item.status)).length,
    'in-production': cases.filter(item => item.status === 'in-production').length,
    'quality-check': cases.filter(item => item.status === 'quality-check').length,
  };
  return `<nav class="prod-stage-nav" aria-label="Production stages"><span class="prod-stage-nav-label">WORK STAGES</span>${navStages.map((stage,index) => `<button type="button" class="prod-stage-link ${selectedStage === stage.key ? 'is-active' : ''}" data-stage-select="${stage.key}" aria-pressed="${selectedStage === stage.key}"><span class="prod-stage-link-copy"><span class="prod-stage-index">0${index + 1}</span><span>${stage.title}</span></span><span class="prod-stage-link-end"><b>${counts[stage.key]}</b><span aria-hidden="true">›</span></span></button>`).join('')}${canOpenDispatch() ? `<a class="prod-stage-link prod-stage-dispatch" href="#/dispatch"><span class="prod-stage-link-copy"><span class="prod-stage-index">04</span><span>Ready for dispatch</span></span><span class="prod-stage-link-end"><b>${cases.filter(item => item.status === 'ready-for-dispatch').length}</b><span aria-hidden="true">↗</span></span></a>` : `<div class="prod-stage-link prod-stage-dispatch"><span class="prod-stage-link-copy"><span class="prod-stage-index">04</span><span>Ready for dispatch</span></span><span class="prod-stage-link-end"><b>${cases.filter(item => item.status === 'ready-for-dispatch').length}</b><span aria-hidden="true">↗</span></span></div>`}<p class="prod-stage-nav-note">Dispatch stays on its own board. QC-passed cases appear there automatically.</p></nav>`;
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

function renderQcModal() {
  return `<div class="prod-modal-backdrop" id="prod-qc-modal" hidden><section class="prod-qc-modal" role="dialog" aria-modal="true" aria-labelledby="prod-qc-title"><header><div><span class="page-kicker">QUALITY CHECK</span><h2 id="prod-qc-title">Review case quality</h2><p id="prod-qc-case"></p></div><button type="button" data-qc-close aria-label="Close quality review">×</button></header>
    <form id="prod-qc-form"><input type="hidden" name="case_id"/><p class="prod-qc-help">Record the checks you actually performed. A passing review moves the case to Ready for dispatch.</p>
      <div id="prod-qc-items"><div class="prod-qc-item"><label><span>Check performed</span><input name="label" maxlength="160" placeholder="Enter a check" required/></label><label><span>Result</span><select name="result"><option value="pass">Pass</option><option value="fail">Fail</option><option value="not-applicable">Not applicable</option></select></label><button type="button" data-qc-remove aria-label="Remove check">×</button></div></div>
      <button type="button" class="prod-qc-add" data-qc-add>+ Add another check</button>
      <label class="prod-qc-field"><span>Overall result</span><select name="outcome"><option value="passed">Passed</option><option value="failed">Failed</option><option value="requires-review">Needs another review</option></select></label>
      <label class="prod-qc-field"><span>Reason <small>(required if failed or another review is needed)</small></span><textarea name="reason" rows="3" maxlength="1000" placeholder="What needs attention?"></textarea></label>
      <p class="prod-qc-error" id="prod-qc-error" role="alert" hidden></p>
      <footer><button type="button" class="prod-action prod-action-secondary" data-qc-close>Cancel</button><button type="submit" class="prod-action prod-action-primary">Save QC review</button></footer>
    </form>
  </section></div>`;
}

function renderQcTemplateModal() {
  if (!['admin', 'management'].includes(currentRole())) return '';
  const caseTypes = [...new Set(cases.flatMap(item => (item.case_stages || []).map(stage => stage.case_type).filter(Boolean)))].sort((a,b) => a.localeCompare(b));
  return `<div class="prod-modal-backdrop" id="prod-template-modal" hidden><section class="prod-qc-modal" role="dialog" aria-modal="true" aria-labelledby="prod-template-title"><header><div><span class="page-kicker">QC SETUP</span><h2 id="prod-template-title">Checklist templates</h2><p>Define the checks your lab performs for each case type. Saving creates a new version; prior versions remain in review history.</p></div><button type="button" data-template-close aria-label="Close checklist setup">×</button></header><div class="prod-template-list">${qcTemplates.map(template => `<button type="button" class="prod-template-row" data-template-edit="${esc(template.id)}"><span><b>${esc(template.case_type)}</b><small>Version ${Number(template.version)} · ${(template.checklist || []).length} checks</small></span><span>Edit →</span></button>`).join('') || '<p class="prod-template-empty">No templates yet. Add a case type and the checks your team performs.</p>'}</div><form id="prod-template-form"><label class="prod-qc-field"><span>Case type</span><input name="case_type" maxlength="100" list="prod-case-types" placeholder="e.g. Crown" required/></label><datalist id="prod-case-types">${caseTypes.map(type => `<option value="${esc(type)}"></option>`).join('')}</datalist><label class="prod-qc-field"><span>Checks <small>(one per line; up to 30)</small></span><textarea name="checks" rows="7" maxlength="5000" placeholder="Enter only the checks used by your lab, one per line" required></textarea></label><p class="prod-qc-error" id="prod-template-error" role="alert" hidden></p><footer><button type="button" class="prod-action prod-action-secondary" data-template-close>Cancel</button><button type="submit" class="prod-action prod-action-primary">Save new version</button></footer></form></section></div>`;
}

function appendQcItem(list, { label = '', result = 'pass', templateCaseType = '', templateVersion = '', placeholder = 'Enter a check' } = {}) {
  const row = document.createElement('div');
  row.className = 'prod-qc-item';
  row.innerHTML = '<label><span>Check performed</span><input name="label" maxlength="160" placeholder="Enter a check" required/></label><label><span>Result</span><select name="result"><option value="pass">Pass</option><option value="fail">Fail</option><option value="not-applicable">Not applicable</option></select></label><button type="button" data-qc-remove aria-label="Remove check">×</button>';
  const input = row.querySelector('input[name="label"]');
  input.value = label;
  input.placeholder = placeholder;
  if (templateCaseType) {
    input.readOnly = true;
    input.title = `From ${templateCaseType} checklist, version ${templateVersion}`;
    row.dataset.templateCaseType = templateCaseType;
    row.dataset.templateVersion = String(templateVersion);
    row.querySelector('[data-qc-remove]').hidden = true;
  }
  row.querySelector('select[name="result"]').value = result;
  list.append(row);
  return row;
}

function renderBoard() {
  return `<section class="prod-board-page">
    <header class="prod-board-header"><div><span class="page-kicker">WORKFLOW / PRODUCTION</span><h1>${currentRole() === 'tech' ? 'My production work' : 'Production board'}</h1><p>${currentRole() === 'tech' ? 'Start assigned tasks and update only your own production work.' : 'Move through waiting work, active production, and quality check. Intake already confirms receipt.'}</p></div><div class="prod-header-actions">${['admin','management'].includes(currentRole()) ? `<div class="prod-view-switch"><button type="button" data-board-view="board" aria-pressed="${boardView === 'board'}">Production board</button><button type="button" data-board-view="mine" aria-pressed="${boardView === 'mine'}">My work</button></div>` : ''}${boardView === 'board' && ['admin','management'].includes(currentRole()) ? '<button type="button" class="prod-header-link" data-template-open>QC checklists</button>' : ''}</div></header>
    ${boardView === 'mine' ? renderMyWork() : `<div class="prod-board-controls"><label><span class="sr-only">Search production cases</span><input id="prod-search" type="search" value="${esc(search)}" placeholder="Search tray, clinic, case reference, tooth, or work type"/></label></div>
    ${renderBulkActions()}
    ${renderAttention()}
    <div class="prod-workspace"><main class="prod-stage-content" id="prod-stage-content">${renderStage(STAGES.find(stage => stage.key === selectedStage) || STAGES[0])}</main>${renderStageNavigation()}</div>
    ${renderHistory()}
    ${renderQcModal()}${renderQcTemplateModal()}`}
  </section>`;
}

function isCaseDetailRoute() {
  if (currentRole() === 'tech') return false;
  return new URLSearchParams(window.location.hash.split('?')[1] || '').has('case');
}

export async function renderProductionBoard() {
  if (isCaseDetailRoute()) return renderProductionDetail();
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

function openQcReview(caseId) {
  const item = cases.find(row => row.id === caseId);
  if (!item) return;
  const modal = document.getElementById('prod-qc-modal');
  const form = document.getElementById('prod-qc-form');
  if (!modal || !form) return;
  form.reset();
  form.elements.case_id.value = caseId;
  const list = form.querySelector('#prod-qc-items');
  list.replaceChildren();
  const caseTypes = [...new Set((item.case_stages || []).map(stage => stage.case_type).filter(Boolean))];
  let templateItems = 0;
  for (const caseType of caseTypes) {
    const template = qcTemplates.find(row => row.case_type.toLowerCase() === caseType.toLowerCase());
    if (!template) continue;
    for (const label of template.checklist || []) {
      appendQcItem(list, { label, templateCaseType: template.case_type, templateVersion: template.version });
      templateItems += 1;
    }
  }
  const missingTypes = caseTypes.filter(type => !qcTemplates.some(row => row.case_type.toLowerCase() === type.toLowerCase()));
  if (missingTypes.length) missingTypes.forEach(type => appendQcItem(list, { placeholder: `Add a check for ${type}` }));
  else if (!templateItems) appendQcItem(list);
  const reason = form.elements.reason;
  reason.required = false;
  const caseText = document.getElementById('prod-qc-case');
  if (caseText) caseText.textContent = `${item.doctor_name || 'Clinic'} · ${item.patient_identifier || `Case ${item.id.slice(0,8)}`}`;
  const error = document.getElementById('prod-qc-error');
  if (error) error.hidden = true;
  modal.hidden = false;
  form.querySelector('input[name="label"]')?.focus();
}

async function updateStatus(button) {
  button.disabled = true;
  const { error } = await supabase.from('cases').update({ status: button.dataset.caseStatus }).eq('id', button.dataset.caseId);
  if (error) { button.disabled = false; notify(error.message || 'Could not update this case.', { type: 'error' }); return; }
  notify(({ received: 'Case received', 'in-production': 'Production started', 'quality-check': 'Case sent to quality check' })[button.dataset.caseStatus] || 'Case updated');
  await renderProductionBoard().then(html => { const root = document.getElementById('app'); if (root && document.body.dataset.route === 'production') root.innerHTML = html; });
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

async function submitQc(form) {
  const data = new FormData(form);
  const labels = [...form.querySelectorAll('.prod-qc-item input[name="label"]')];
  const results = [...form.querySelectorAll('.prod-qc-item select[name="result"]')];
  const checklist = labels.map((input,index) => {
    const row = input.closest('.prod-qc-item');
    return { label: input.value.trim(), result: results[index]?.value,
      ...(row?.dataset.templateCaseType ? { template_case_type: row.dataset.templateCaseType, template_version: Number(row.dataset.templateVersion) } : {}) };
  }).filter(item => item.label);
  if (!checklist.length) throw new Error('Add at least one completed check.');
  const outcome = String(data.get('outcome'));
  const reason = String(data.get('reason') || '').trim() || null;
  if (outcome !== 'passed' && !reason) throw new Error('Add a reason when QC fails or needs another review.');
  const { error } = await supabase.rpc('submit_qc_review', { p_case_id: data.get('case_id'), p_outcome: outcome, p_checklist_snapshot: checklist, p_reason: reason });
  if (error) throw error;
  document.getElementById('prod-qc-modal').hidden = true;
  notify(outcome === 'passed' ? 'QC passed. Case is ready for dispatch.' : outcome === 'failed' ? 'Issue recorded. Case is held in Quality check until corrected and reviewed again.' : 'QC review saved. Case remains held for another review.');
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
      if (selectCase.checked && !selectedCaseIds.has(selectCase.dataset.bulkCaseId) && selectedBulkCases().length >= BULK_SELECTION_LIMIT) {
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
  root.addEventListener('click', async event => {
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
    const bulkStatus = event.target.closest('[data-bulk-status]');
    if (bulkStatus) { await updateBulkStatus(bulkStatus); return; }
    const templateOpen = event.target.closest('[data-template-open]');
    if (templateOpen) { const modal = document.getElementById('prod-template-modal'); if (modal) modal.hidden = false; return; }
    const templateClose = event.target.closest('[data-template-close]');
    if (templateClose) { const modal = document.getElementById('prod-template-modal'); if (modal) modal.hidden = true; return; }
    if (event.target.id === 'prod-template-modal') { event.target.hidden = true; return; }
    const templateEdit = event.target.closest('[data-template-edit]');
    if (templateEdit) {
      const template = qcTemplates.find(row => row.id === templateEdit.dataset.templateEdit);
      const form = document.getElementById('prod-template-form');
      if (template && form) {
        form.elements.case_type.value = template.case_type;
        form.elements.checks.value = (template.checklist || []).join('\n');
        form.elements.case_type.focus();
      }
      return;
    }
    const close = event.target.closest('[data-qc-close]');
    if (close) { const modal = document.getElementById('prod-qc-modal'); if (modal) modal.hidden = true; return; }
    if (event.target.id === 'prod-qc-modal') { event.target.hidden = true; return; }
    const add = event.target.closest('[data-qc-add]');
    if (add) {
      const list = document.getElementById('prod-qc-items');
      const row = appendQcItem(list);
      row.querySelector('input')?.focus(); return;
    }
    const remove = event.target.closest('[data-qc-remove]');
    if (remove) { if (document.querySelectorAll('.prod-qc-item').length > 1) remove.closest('.prod-qc-item')?.remove(); return; }
    const open = event.target.closest('[data-open-qc]');
    if (open) { openQcReview(open.dataset.openQc); return; }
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
  root.addEventListener('change', event => {
    if (event.target.name !== 'outcome' || !event.target.closest('#prod-qc-form')) return;
    const reason = document.querySelector('#prod-qc-form [name="reason"]');
    if (reason) reason.required = event.target.value !== 'passed';
  });
  root.addEventListener('submit', async event => {
    if (event.target.id === 'prod-template-form') {
      event.preventDefault();
      const form = event.target;
      const button = form.querySelector('[type="submit"]');
      const errorNode = document.getElementById('prod-template-error');
      const caseType = form.elements.case_type.value.trim();
      const checks = form.elements.checks.value.split('\n').map(value => value.trim()).filter(Boolean);
      if (!caseType || !checks.length || checks.length > 30 || checks.some(value => value.length > 160)) {
        if (errorNode) { errorNode.textContent = 'Enter a case type and between 1 and 30 checks, each 160 characters or fewer.'; errorNode.hidden = false; }
        return;
      }
      button.disabled = true;
      if (errorNode) errorNode.hidden = true;
      const { data, error } = await supabase.rpc('save_qc_checklist_template', { p_case_type: caseType, p_checklist: checks });
      if (error) {
        if (errorNode) { errorNode.textContent = error.message || 'Could not save the checklist template.'; errorNode.hidden = false; }
        button.disabled = false;
        return;
      }
      notify(`Checklist template saved as version ${data}.`);
      await loadCases();
      const root = document.getElementById('app');
      if (root && document.body.dataset.route === 'production') root.innerHTML = renderBoard();
      return;
    }
    if (event.target.id !== 'prod-qc-form') return;
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('[type="submit"]');
    const errorNode = document.getElementById('prod-qc-error');
    button.disabled = true;
    if (errorNode) errorNode.hidden = true;
    try { await submitQc(form); }
    catch (error) {
      if (errorNode) { errorNode.textContent = error.message || 'Could not save this QC review.'; errorNode.hidden = false; }
      button.disabled = false;
    }
  });
}
