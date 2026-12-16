import { supabase } from '../supabase.js?v=20261212-ui';
import { renderProduction as renderProductionDetail, wireProduction as wireProductionDetail } from './production.js?v=20261216-case-detail';
import { showConfirm, showPrompt } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { notify } from '../ui-feedback.js?v=20261212-1';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const statusText = value => String(value || '').replaceAll('-', ' ').replace(/\b\w/g, char => char.toUpperCase());
const dateText = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';
const currentRole = () => document.body.dataset.role || '';
const canStartWork = () => ['tech', 'admin', 'management'].includes(currentRole());
const canReceive = () => ['reception', 'admin', 'management'].includes(currentRole());
const canReviewQc = () => ['admin', 'management'].includes(currentRole());
const canOpenDispatch = () => ['admin', 'management', 'dispatcher'].includes(currentRole());
const canResolveDelivery = () => ['admin', 'management', 'reception', 'dispatcher'].includes(currentRole());
const STAGES = [
  { key: 'to-start', title: 'To start', statuses: ['in-queue','received','returned'], empty: 'New cases appear here when intake is complete.' },
  { key: 'in-production', title: 'In production', statuses: ['in-production'], empty: 'Cases appear here when production starts.' },
  { key: 'quality-check', title: 'Quality check', statuses: ['quality-check'], empty: 'Cases appear here when they are sent for review.' },
  { key: 'ready', title: 'Ready for dispatch', statuses: ['ready-for-dispatch'], empty: 'Cases appear here after a QC pass or an authorized override.' },
];
let cases = [];
let latestReviews = new Map();
let search = '';
let mobileStage = 'all';
const selectedCaseIds = new Set();
const BULK_SELECTION_LIMIT = 100;

async function loadCases() {
  const rows = [];
  for (let page = 0; ; page += 1) {
    const { data, error } = await supabase.from('cases')
      .select('id,received_date,doctor_name,patient_identifier,delivery_date,status,updated_at,case_stages(id,case_type,label,quantity)')
      .order('delivery_date', { ascending: true, nullsFirst: false }).order('id', { ascending: true })
      .range(page * 1000, (page + 1) * 1000 - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  cases = rows;
  const { data: reviews, error: reviewError } = await supabase.from('qc_reviews')
    .select('id,case_id,outcome,reason,reviewed_at,reviewer_id')
    .order('reviewed_at', { ascending: false }).order('id', { ascending: false }).limit(5000);
  if (reviewError) throw reviewError;
  latestReviews = new Map();
  for (const review of reviews || []) if (!latestReviews.has(review.case_id)) latestReviews.set(review.case_id, review);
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
  return [item.doctor_name, item.patient_identifier, item.status, work].some(value => String(value || '').toLowerCase().includes(query));
}

function caseAction(item) {
  if (item.status === 'in-queue' && canReceive()) return '<button type="button" class="prod-action prod-action-secondary" data-case-status="received" data-case-id="' + esc(item.id) + '">Mark received</button>';
  if (item.status === 'received' && canStartWork()) return `<button type="button" class="prod-action prod-action-primary" data-case-status="in-production" data-case-id="${esc(item.id)}">Start production</button>`;
  if (item.status === 'returned' && canReviewQc()) return `<button type="button" class="prod-action prod-action-primary" data-case-status="in-production" data-case-id="${esc(item.id)}">Return to production</button>`;
  if (item.status === 'delivery-failed' && canResolveDelivery()) return `<button type="button" class="prod-action prod-action-secondary" data-case-status="returned" data-case-id="${esc(item.id)}">Mark returned</button>`;
  if (item.status === 'in-production' && canStartWork()) return `<button type="button" class="prod-action prod-action-primary" data-case-status="quality-check" data-case-id="${esc(item.id)}">Send to quality check</button>`;
  if (item.status === 'quality-check' && canReviewQc()) return `<button type="button" class="prod-action prod-action-primary" data-open-qc="${esc(item.id)}">Review quality</button>`;
  return '';
}

function isBulkSelectable(item) { return canStartWork() && ['received', 'in-production'].includes(item.status); }
function matchingBulkCases() {
  const stage = STAGES.find(item => item.key === mobileStage);
  return visibleCases().filter(isBulkSelectable).filter(item => !stage || stage.statuses.includes(item.status));
}
function selectedBulkCases() { return cases.filter(item => selectedCaseIds.has(item.id) && isBulkSelectable(item)); }

function renderBulkActions() {
  if (!canStartWork()) return '';
  const matching = matchingBulkCases();
  const eligible = matching.slice(0, BULK_SELECTION_LIMIT);
  const selected = selectedBulkCases();
  const toStart = selected.filter(item => item.status === 'received');
  const toQc = selected.filter(item => item.status === 'in-production');
  const allSelected = eligible.length > 0 && eligible.every(item => selectedCaseIds.has(item.id));
  if (!eligible.length && !selected.length) return '';
  return `<section class="prod-bulk-bar" aria-label="Select and update multiple cases"><div class="prod-bulk-selection"><button type="button" class="prod-bulk-select-all" data-bulk-select-all>${allSelected ? 'Clear matching selection' : matching.length > BULK_SELECTION_LIMIT ? `Select first ${BULK_SELECTION_LIMIT} matching (${matching.length} total)` : `Select all matching (${eligible.length})`}</button><span>${selected.length} selected</span></div><div class="prod-bulk-buttons">${toStart.length ? `<button type="button" class="prod-action prod-action-primary" data-bulk-status="in-production">Start production (${toStart.length})</button>` : ''}${toQc.length ? `<button type="button" class="prod-action prod-action-primary" data-bulk-status="quality-check">Send to quality check (${toQc.length})</button>` : ''}${selectedCaseIds.size ? '<button type="button" class="prod-action prod-action-secondary" data-bulk-clear>Clear selection</button>' : ''}</div></section>`;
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
  const needsReview = review?.outcome === 'requires-review';
  return `<article class="prod-case-card ${selectedCaseIds.has(item.id) ? 'is-selected' : ''}">
    <header><span class="prod-case-status">${esc(statusText(item.status))}</span><span class="prod-due ${due.className}">${esc(due.label)}</span></header>
    <h4>${esc(item.doctor_name || 'Clinic not recorded')}</h4>
    <p class="prod-case-reference">${esc(item.patient_identifier || `Case ${String(item.id).slice(0,8)}`)}</p>
    ${stageText.length ? `<div class="prod-work-types">${stageText.slice(0,3).map(label => `<span>${esc(label)}</span>`).join('')}${stageText.length > 3 ? `<span>+${stageText.length - 3} more</span>` : ''}</div>` : '<p class="prod-case-reference">No work type listed</p>'}
    <div class="prod-case-foot"><span>Received ${esc(dateText(item.received_date))}</span>${review ? `<span class="prod-qc-state ${isOverride ? 'is-override' : review.outcome === 'passed' ? 'is-passed' : review.outcome === 'failed' ? 'is-failed' : 'is-review'}">QC ${esc(statusText(review.outcome))}</span>` : ''}</div>
    ${isOverride && review.reason ? `<p class="prod-override-reason">Override reason: ${esc(review.reason)}</p>` : ''}
    ${qcFailed ? `<p class="prod-case-alert">Last QC review failed${review.reason ? `: ${esc(review.reason)}` : '. Correct the issue, then run a new review.'}</p>` : ''}
    ${needsReview ? `<p class="prod-case-alert">Last QC review needs another look${review.reason ? `: ${esc(review.reason)}` : '.'}</p>` : ''}
    ${item.status === 'delivery-failed' ? '<p class="prod-case-alert">Delivery failed. Check the dispatch record before returning this case to production.</p>' : ''}
    ${isBulkSelectable(item) ? `<label class="prod-case-select"><input type="checkbox" data-bulk-case-id="${esc(item.id)}" ${selectedCaseIds.has(item.id) ? 'checked' : ''}/><span>Select for batch update</span></label>` : ''}
    <div class="prod-card-actions"><a class="prod-action prod-action-secondary" href="#/production?case=${encodeURIComponent(item.id)}">Open case details <span aria-hidden="true">→</span></a>${caseAction(item)}${canOverride ? `<button type="button" class="prod-action prod-action-override" data-qc-override="${esc(item.id)}">Override QC &amp; mark ready</button>` : ''}</div>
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
  return `<section class="prod-lane" data-stage="${stage.key}"><header class="prod-lane-heading"><div><h2>${stage.title}</h2><p>${stage.key === 'to-start' ? 'Receive and begin new work.' : stage.key === 'in-production' ? 'Work currently being made.' : stage.key === 'quality-check' ? 'An authorized reviewer checks finished work.' : 'Passed or overridden cases can be packed.'}</p></div><span class="prod-lane-count">${rows.length}</span></header>${stage.key === 'ready' && canOpenDispatch() ? '<a class="prod-lane-link" href="#/dispatch">Open dispatch board →</a>' : ''}<div class="prod-lane-cases">${rows.map(renderCaseCard).join('') || `<div class="prod-lane-empty"><b>Nothing waiting here</b><span>${stage.empty}</span></div>`}</div></section>`;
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

function renderBoard() {
  const activeStages = STAGES.map(stage => ({ ...stage, count: cases.filter(item => stage.statuses.includes(item.status)).length }));
  const attentionCount = cases.filter(item => item.status === 'delivery-failed').length;
  const readyCount = cases.filter(item => item.status === 'ready-for-dispatch').length;
  const startCount = cases.filter(item => ['in-queue','received','returned'].includes(item.status)).length;
  const productionCount = cases.filter(item => item.status === 'in-production').length;
  const qcCount = cases.filter(item => item.status === 'quality-check').length;
  return `<section class="prod-board-page">
    <header class="prod-board-header"><div><span class="page-kicker">WORKFLOW / PRODUCTION</span><h1>Production board</h1><p>See what is waiting, what is being made, and what needs a quality check.</p></div>${canOpenDispatch() ? '<a class="prod-header-link" href="#/dispatch">Go to dispatch <span aria-hidden="true">→</span></a>' : ''}</header>
    <div class="prod-summary" aria-label="Production queue counts"><div><span>To start</span><b>${startCount}</b></div><div><span>In production</span><b>${productionCount}</b></div><div><span>Quality check</span><b>${qcCount}</b></div><div><span>Ready to dispatch</span><b>${readyCount}</b></div></div>
    <div class="prod-board-controls"><label><span class="sr-only">Search the production board</span><input id="prod-search" type="search" value="${esc(search)}" placeholder="Search clinic, case reference, or work type"/></label><label class="prod-mobile-filter"><span>Show stage</span><select id="prod-mobile-stage"><option value="all" ${mobileStage === 'all' ? 'selected' : ''}>All stages</option>${STAGES.map(stage => `<option value="${stage.key}" ${mobileStage === stage.key ? 'selected' : ''}>${stage.title}</option>`).join('')}</select></label></div>
    ${renderBulkActions()}
    ${renderAttention()}
    <div class="prod-lanes" id="prod-lanes" data-mobile-stage="${esc(mobileStage)}">${activeStages.map(renderStage).join('')}</div>
    ${renderHistory()}
    ${renderQcModal()}
  </section>`;
}

function isCaseDetailRoute() {
  return new URLSearchParams(window.location.hash.split('?')[1] || '').has('case');
}

export async function renderProductionBoard() {
  if (isCaseDetailRoute()) return renderProductionDetail();
  await loadCases();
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
  const rows = form.querySelectorAll('.prod-qc-item');
  rows.forEach((row,index) => { if (index > 0) row.remove(); });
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
  const selected = selectedBulkCases().filter(item => status === 'in-production' ? item.status === 'received' : item.status === 'in-production');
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
  const checklist = labels.map((input,index) => ({ label: input.value.trim(), result: results[index]?.value })).filter(item => item.label);
  if (!checklist.length) throw new Error('Add at least one completed check.');
  const outcome = String(data.get('outcome'));
  const reason = String(data.get('reason') || '').trim() || null;
  if (outcome !== 'passed' && !reason) throw new Error('Add a reason when QC fails or needs another review.');
  const { error } = await supabase.rpc('submit_qc_review', { p_case_id: data.get('case_id'), p_outcome: outcome, p_checklist_snapshot: checklist, p_reason: reason });
  if (error) throw error;
  document.getElementById('prod-qc-modal').hidden = true;
  notify(outcome === 'passed' ? 'QC passed. Case is ready for dispatch.' : outcome === 'failed' ? 'QC failed. Case returned to production.' : 'QC review saved. Another review is needed.');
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
    if (event.target.id !== 'prod-mobile-stage') return;
    mobileStage = event.target.value;
    paintBoard();
  });
  root.addEventListener('click', async event => {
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
    const close = event.target.closest('[data-qc-close]');
    if (close) { const modal = document.getElementById('prod-qc-modal'); if (modal) modal.hidden = true; return; }
    if (event.target.id === 'prod-qc-modal') { event.target.hidden = true; return; }
    const add = event.target.closest('[data-qc-add]');
    if (add) {
      const list = document.getElementById('prod-qc-items');
      const row = document.createElement('div'); row.className = 'prod-qc-item';
      row.innerHTML = '<label><span>Check performed</span><input name="label" maxlength="160" placeholder="Enter a check" required/></label><label><span>Result</span><select name="result"><option value="pass">Pass</option><option value="fail">Fail</option><option value="not-applicable">Not applicable</option></select></label><button type="button" data-qc-remove aria-label="Remove check">×</button>';
      list?.append(row); row.querySelector('input')?.focus(); return;
    }
    const remove = event.target.closest('[data-qc-remove]');
    if (remove) { if (document.querySelectorAll('.prod-qc-item').length > 1) remove.closest('.prod-qc-item')?.remove(); return; }
    const open = event.target.closest('[data-open-qc]');
    if (open) { openQcReview(open.dataset.openQc); return; }
    const override = event.target.closest('[data-qc-override]');
    if (override) { await overrideQc(override); return; }
    const status = event.target.closest('[data-case-status]');
    if (status) { await updateStatus(status); return; }
  });
  root.addEventListener('change', event => {
    if (event.target.name !== 'outcome' || !event.target.closest('#prod-qc-form')) return;
    const reason = document.querySelector('#prod-qc-form [name="reason"]');
    if (reason) reason.required = event.target.value !== 'passed';
  });
  root.addEventListener('submit', async event => {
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
