import { supabase } from '../supabase.js?v=20261212-ui';
import { showPrompt } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { notify } from '../ui-feedback.js?v=20261212-1';

let state = { cases: [], tasks: [], reviews: [], dispatches: [], items: [], events: [], userId: null };
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const statusLabel = value => String(value ?? '').replaceAll('-', ' ').replace(/\b\w/g, char => char.toUpperCase());
const dateLabel = value => value ? new Date(value.includes('T') ? value : `${value}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '—';
const timeLabel = value => value ? new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
const latestByCase = rows => rows.reduce((map, row) => {
  if (!map.has(row.case_id) || new Date(row.reviewed_at) > new Date(map.get(row.case_id).reviewed_at)) map.set(row.case_id, row);
  return map;
}, new Map());

async function loadState() {
  const [casesResult, tasksResult, reviewsResult, dispatchesResult, itemsResult, eventsResult, userResult] = await Promise.all([
    supabase.from('cases').select('id,received_date,doctor_name,patient_identifier,delivery_date,status,remake_of_case_id').order('received_date', { ascending: false }).limit(500),
    supabase.from('production_tasks').select('id,case_id,title,instructions,position,status,assigned_to,blocked_reason,started_at,completed_at,created_at').order('position').order('created_at'),
    supabase.from('qc_reviews').select('id,case_id,outcome,reason,reviewed_at,reviewer_id,checklist_snapshot').order('reviewed_at', { ascending: false }),
    supabase.from('dispatches').select('id,dispatch_ref,destination,method,courier_name,status,tracking_reference,handover_person,dispatched_at,delivered_at,delivery_note,created_at').order('created_at', { ascending: false }),
    supabase.from('dispatch_items').select('id,dispatch_id,case_id,outcome,recipient,outcome_note'),
    supabase.from('case_events').select('id,case_id,event_type,actor_id,happened_at,payload').order('happened_at', { ascending: false }).limit(120),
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
    'in-queue': ['received', 'Receive case'],
    received: ['in-production', 'Start production'],
    'delivery-failed': ['returned', 'Mark returned'],
    returned: ['in-production', 'Return to production'],
  };
  return actions[status] ?? null;
}

function renderCaseCard(item, reviewsByCase, activeCaseIds) {
  const latestReview = reviewsByCase.get(item.id);
  const tasks = state.tasks.filter(task => task.case_id === item.id);
  const next = nextCaseAction(item.status);
  const canReview = item.status === 'quality-check';
  const isActive = !['delivered', 'complete'].includes(item.status);
  return `<article class="p2-case-card">
    <div class="p2-case-topline"><span class="p2-status p2-status-${escapeHTML(item.status)}">${statusLabel(item.status)}</span><span class="p2-due">Due ${dateLabel(item.delivery_date)}</span></div>
    <h3>${escapeHTML(item.doctor_name || 'Unnamed clinic')}</h3>
    <p class="p2-case-sub">${escapeHTML(item.patient_identifier || 'Case')} · received ${dateLabel(item.received_date)}</p>
    <div class="p2-case-meta"><span>QC: <b>${escapeHTML(latestReview ? statusLabel(latestReview.outcome) : 'Not reviewed')}</b></span><span>${tasks.filter(task => task.status === 'completed').length}/${tasks.length} tasks complete</span></div>
    ${latestReview?.reason ? `<p class="p2-note">Latest review: ${escapeHTML(latestReview.reason)}</p>` : ''}
    ${canReview ? `<button class="p2-button p2-button-primary p2-full-button" type="button" data-action="qc-open" data-id="${escapeHTML(item.id)}">Review quality</button>` : ''}
    <ul class="p2-task-list">${tasks.length ? tasks.map(renderTask).join('') : '<li class="p2-empty-task">No production tasks yet.</li>'}</ul>
    ${isActive ? `<form class="p2-add-task" data-task-form data-case-id="${escapeHTML(item.id)}"><label class="sr-only" for="task-${escapeHTML(item.id)}">New task</label><input id="task-${escapeHTML(item.id)}" name="title" maxlength="120" placeholder="Add a production task" required /><button type="submit" aria-label="Add task">＋</button></form>` : ''}
    <div class="p2-card-actions">
      ${next ? `<button class="p2-button p2-button-secondary" type="button" data-action="case-status" data-id="${escapeHTML(item.id)}" data-status="${escapeHTML(next[0])}">${escapeHTML(next[1])}</button>` : ''}
      ${item.status === 'in-production' ? `<button class="p2-link-button" type="button" data-action="qc-open" data-id="${escapeHTML(item.id)}">Submit QC review</button>` : ''}
      ${activeCaseIds.has(item.id) ? '<span class="p2-active-dispatch">On an active dispatch</span>' : ''}
    </div>
  </article>`;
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

export async function renderProduction() {
  await loadState();
  const reviewsByCase = latestByCase(state.reviews);
  const activeCaseIds = new Set(state.items.filter(item => state.dispatches.some(dispatch => dispatch.id === item.dispatch_id && ['preparing', 'dispatched', 'in-transit'].includes(dispatch.status))).map(item => item.case_id));
  const active = state.cases.filter(item => !['delivered', 'complete'].includes(item.status));
  const qcReady = state.cases.filter(item => item.status === 'ready-for-dispatch' && reviewsByCase.get(item.id)?.outcome === 'passed' && !activeCaseIds.has(item.id));
  const openTasks = state.tasks.filter(task => task.status !== 'completed').length;
  const activeDispatches = state.dispatches.filter(dispatch => ['preparing', 'dispatched', 'in-transit'].includes(dispatch.status));
  const recentEvents = state.events.slice(0, 8);
  const reference = `DSP-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

  return `<section class="p2-page">
    <header class="p2-page-header"><div><span class="page-kicker">WORKSPACE / PRODUCTION</span><h1>Production & dispatch</h1><p>Tasks, quality checks, and manual delivery runs in one place.</p></div><button class="p2-button p2-button-secondary" type="button" data-action="refresh">Refresh</button></header>
    <div class="p2-kpis"><div><span>Active cases</span><strong>${active.length}</strong></div><div><span>Open tasks</span><strong>${openTasks}</strong></div><div><span>Ready for dispatch</span><strong>${qcReady.length}</strong></div><div><span>Active runs</span><strong>${activeDispatches.length}</strong></div></div>
    <nav class="p2-tabs" aria-label="Production sections"><button type="button" data-action="scroll" data-target="production-board">Production board</button><button type="button" data-action="scroll" data-target="dispatch-queue">Dispatch</button><button type="button" data-action="scroll" data-target="recent-events">Recent activity</button></nav>
    <section class="p2-section" id="production-board"><div class="p2-section-heading"><div><h2>Production board</h2><p>Move a case through the guarded workflow; task steps are tracked separately from billable stages.</p></div></div>
      ${active.length ? `<div class="p2-case-grid">${active.map(item => renderCaseCard(item, reviewsByCase, activeCaseIds)).join('')}</div>` : '<p class="p2-empty">No active cases right now.</p>'}
    </section>
    <section class="p2-section" id="dispatch-queue"><div class="p2-section-heading"><div><h2>Manual dispatch</h2><p>Only QC-passed cases in “Ready for dispatch” can be added.</p></div></div>
      ${qcReady.length ? `<form id="p2-dispatch-form" class="p2-dispatch-form"><input type="hidden" name="dispatch_ref" value="${escapeHTML(reference)}"/><div class="p2-dispatch-fields"><label class="p2-field">Destination / clinic<input name="destination" maxlength="160" required /></label><label class="p2-field">Method<input name="method" maxlength="80" placeholder="Lab pickup, staff delivery…" required /></label><label class="p2-field">Courier / person<input name="courier_name" maxlength="120" /></label></div><fieldset><legend>Select cases for this run</legend>${qcReady.map(item => `<label class="p2-case-choice"><input type="checkbox" name="case_ids" value="${escapeHTML(item.id)}"/><span><b>${escapeHTML(item.patient_identifier || item.doctor_name || 'Case')}</b><small>${escapeHTML(item.doctor_name)} · due ${dateLabel(item.delivery_date)}</small></span></label>`).join('')}</fieldset><button class="p2-button p2-button-primary" type="submit">Create dispatch run</button></form>` : '<p class="p2-empty">No QC-cleared cases are waiting for dispatch.</p>'}
      <div class="p2-dispatch-grid">${state.dispatches.map(renderDispatch).join('') || '<p class="p2-empty">No dispatch runs recorded yet.</p>'}</div>
    </section>
    <section class="p2-section" id="recent-events"><div class="p2-section-heading"><div><h2>Recent activity</h2><p>New events only; no earlier history is fabricated.</p></div></div><ul class="p2-event-list">${recentEvents.map(event => {
      const record = state.cases.find(item => item.id === event.case_id);
      return `<li><span class="p2-event-dot"></span><div><strong>${escapeHTML(statusLabel(event.event_type))}</strong><small>${escapeHTML(record?.patient_identifier || record?.doctor_name || 'Case')} · ${timeLabel(event.happened_at)}</small></div></li>`;
    }).join('') || '<li class="p2-empty-task">No operational events yet.</li>'}</ul></section>
    ${renderQcModal()}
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

function wireProduction() {
  const root = document.getElementById('app');
  if (!root || root.dataset.productionWired === 'true') return;
  root.dataset.productionWired = 'true';
  root.addEventListener('click', async event => {
    if (document.body.dataset.route !== 'production') return;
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
  root.addEventListener('change', event => {
    if (document.body.dataset.route !== 'production' || event.target.name !== 'outcome') return;
    const reason = document.querySelector('#p2-qc-form [name="reason"]');
    if (reason) reason.required = event.target.value !== 'passed';
  });
}

export { wireProduction };
