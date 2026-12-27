import { supabase } from '../supabase.js?v=20261212-ui';
import { notify } from '../ui-feedback.js?v=20261220-onyx-dismiss';
import { showPrompt } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { isMissingRpcError } from '../db-capabilities.js?v=20261227-money';

let selectedDate = '';
let stops = [];
const today = () => new Date().toLocaleDateString('en-CA');

async function chooseInitialRouteDate() {
  if (selectedDate) return;
  selectedDate = today();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return;
  const { data, error } = await supabase.from('delivery_runs')
    .select('delivery_date')
    .eq('agent_id', user.id)
    .gte('delivery_date', selectedDate)
    .in('status', ['assigned', 'in-progress'])
    .order('delivery_date', { ascending: true })
    .limit(20);
  if (!error && data?.length) selectedDate = data[0].delivery_date;
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const mapUrl = stop => {
  const query = stop.latitude != null && stop.longitude != null ? `${stop.latitude},${stop.longitude}` : stop.clinic_address;
  return query ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}` : '';
};

function renderTask(stop, type, status, count) {
  if (!status) return '';
  const isDelivery = type === 'delivery';
  const label = isDelivery ? `Deliver ${count} case${count === 1 ? '' : 's'}` : 'Collect clinic pickup';
  const finished = status === 'completed';
  const failed = status === 'failed';
  const actionLabel = isDelivery ? 'Mark delivered' : 'Mark picked up';
  const stateText = finished
    ? (isDelivery ? 'Delivered' : 'Picked up')
    : failed ? 'Could not deliver' : 'Ready to complete';
  const failButton = isDelivery && !finished && !failed
    ? `<button class="delivery-task-fail" type="button" data-stop-fail="${esc(stop.stop_id)}" aria-label="Record that ${esc(stop.clinic_name || stop.doctor_name)} could not be delivered">Could not deliver</button>`
    : '';
  return `<div class="delivery-agent-task ${finished ? 'is-complete' : ''} ${failed ? 'is-failed' : ''}">
    <span class="delivery-task-label"><span class="delivery-task-check" aria-hidden="true">${finished ? '✓' : failed ? '!' : ''}</span><span><b>${label}</b><small>${stateText}${failed && stop.delivery_note ? ` · ${esc(stop.delivery_note)}` : ''}</small></span></span>
    ${finished ? '<span class="delivery-task-done">Complete</span>' : failed ? '<span class="delivery-task-done">Failed</span>' : `<button class="delivery-task-complete" type="button" data-stop-action="complete" data-stop-id="${esc(stop.stop_id)}" data-task-type="${type}" aria-label="${actionLabel} for ${esc(stop.clinic_name || stop.doctor_name)}">${actionLabel}</button>${failButton}`}
  </div>`;
}

function renderStop(stop) {
  const url = mapUrl(stop);
  return `<article class="delivery-agent-stop"><div class="delivery-agent-stop-number" aria-label="Stop ${stop.stop_order}">${String(stop.stop_order).padStart(2, '0')}</div>
    <div class="delivery-agent-stop-content"><header><div><span class="delivery-stop-clinic">${esc(stop.clinic_name || 'Clinic')}</span><h2>${esc(stop.doctor_name)}</h2></div>${url ? `<a class="delivery-map-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(stop.clinic_name || stop.doctor_name)} in Maps">Directions <span aria-hidden="true">↗</span></a>` : ''}</header>
      ${stop.clinic_address ? `<p class="delivery-agent-address">${esc(stop.clinic_address)}</p>` : '<p class="delivery-agent-address delivery-no-address">Clinic location has not been added yet.</p>'}
      <div class="delivery-agent-tasks">${renderTask(stop, 'delivery', stop.delivery_status, Number(stop.delivery_case_count))}${renderTask(stop, 'pickup', stop.pickup_status, 0)}</div>
    </div></article>`;
}

function runProgress(run) {
  const tasks = run.stops.flatMap(stop => [stop.delivery_status, stop.pickup_status].filter(Boolean));
  const completed = tasks.filter(status => status === 'completed').length;
  const failed = tasks.filter(status => status === 'failed').length;
  return { total: tasks.length, completed, failed, pending: tasks.length - completed - failed };
}

function renderRun(runId, run) {
  const progress = runProgress(run);
  const pickupPending = run.stops.some(stop => stop.pickup_status && stop.pickup_status !== 'completed');
  const bulkLabel = pickupPending ? 'Complete all tasks' : 'Mark all delivered';
  const runStatus = run.status === 'completed' ? 'Completed' : 'In progress';
  return `<section class="delivery-agent-run" data-run-id="${esc(runId)}">
    <header class="delivery-agent-run-heading"><div><span class="delivery-run-eyebrow">${esc(run.date ? new Date(`${run.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Delivery route')}</span><h2>${runStatus}</h2><p>${run.stops.length} clinic stop${run.stops.length === 1 ? '' : 's'} · ${progress.completed} of ${progress.total} tasks complete${progress.failed ? ` · ${progress.failed} failed` : ''}</p></div><span class="delivery-run-status ${run.status === 'completed' ? 'is-complete' : 'is-active'}">${runStatus}</span></header>
    ${progress.pending ? `<div class="delivery-run-bulk"><div><b>${progress.pending} task${progress.pending === 1 ? '' : 's'} remaining</b><small>Finish the whole route in one action.</small></div><button class="delivery-task-complete delivery-task-complete-all" type="button" data-complete-run="${esc(runId)}">${bulkLabel}</button></div>` : '<p class="delivery-run-finished">All tasks on this route are complete.</p>'}
    <div class="delivery-agent-stop-list">${run.stops.sort((a,b) => a.stop_order-b.stop_order).map(renderStop).join('')}</div>
  </section>`;
}

export async function renderDeliveryAgent() {
  await chooseInitialRouteDate();
  const { data, error } = await supabase.rpc('get_my_delivery_stops', { p_delivery_date: selectedDate });
  if (error) throw error;
  stops = data || [];
  const runs = new Map();
  for (const stop of stops) {
    if (!runs.has(stop.run_id)) runs.set(stop.run_id, { date: stop.delivery_date, status: stop.run_status, stops: [] });
    runs.get(stop.run_id).stops.push(stop);
  }
  const overall = [...runs.values()].reduce((total, run) => {
    const progress = runProgress(run);
    total.completed += progress.completed;
    total.tasks += progress.total;
    total.stops += run.stops.length;
    return total;
  }, { completed: 0, tasks: 0, stops: 0 });
  const progressPercent = overall.tasks ? Math.round(overall.completed / overall.tasks * 100) : 0;
  const pushSupported = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  const pushPermission = pushSupported ? Notification.permission : 'unsupported';
  const pushButton = !pushSupported
    ? '<span class="delivery-push-note">Notifications are not available in this browser.</span>'
    : pushPermission === 'granted'
      ? '<button class="delivery-push-control" type="button" data-push-toggle="disable">Notifications on · Manage</button>'
      : pushPermission === 'denied'
        ? '<span class="delivery-push-note">Notifications are blocked in browser settings.</span>'
        : '<button class="delivery-push-control" type="button" data-push-toggle="enable">Enable notifications</button>';
  const selectedDateLabel = new Date(`${selectedDate}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return `<section class="delivery-agent-page">
    <header class="delivery-agent-heading"><div><span class="page-kicker">DELIVERY ROUTE</span><h1>Your deliveries</h1><p>Clinic stops assigned to you. Mark each delivery or pickup when it is done.</p></div><div class="delivery-agent-date-actions"><label class="delivery-date-picker"><span>Route date</span><input id="agent-delivery-date" type="date" value="${esc(selectedDate)}" /></label><button class="delivery-refresh-button" type="button" data-refresh-delivery-route aria-label="Refresh route">Refresh</button></div></header>
    <section class="delivery-agent-summary" aria-label="Route progress">
      <div class="delivery-agent-stat"><span>ROUTE DATE</span><strong>${esc(selectedDateLabel)}</strong></div>
      <div class="delivery-agent-stat"><span>CLINIC STOPS</span><strong>${overall.stops}</strong></div>
      <div class="delivery-agent-stat"><span>TASKS DONE</span><strong>${overall.completed}<small> / ${overall.tasks}</small></strong></div>
      <div class="delivery-agent-progress"><div><span>Overall progress</span><b>${progressPercent}%</b></div><div class="delivery-progress-track" role="progressbar" aria-label="Route completion" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progressPercent}"><span style="width:${progressPercent}%"></span></div></div>
    </section>
    <div class="delivery-agent-notifications"><span><b>Route updates</b><small>Get a notification when your route changes.</small></span>${pushButton}</div>
    ${stops.length ? [...runs.entries()].map(([runId, run]) => renderRun(runId, run)).join('') : `<div class="delivery-agent-empty"><div aria-hidden="true">✓</div><h2>No route assigned</h2><p>No route is assigned for ${esc(selectedDateLabel)}. Choose another date or refresh. New assignments will appear here automatically.</p></div>`}
    <p class="delivery-agent-privacy">Only clinic details and package counts are shown on your route.</p>
  </section>`;
}

async function enablePush(button) {
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Push notifications are not supported by this browser.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Allow notifications in the browser to enable route alerts.');
  const { data: config, error: configError } = await supabase.functions.invoke('delivery-push', { body: { action: 'config' } });
  if (configError) throw configError;
  if (!config?.public_key) throw new Error('Push notifications are not configured yet.');
  const registration = await navigator.serviceWorker.ready;
  const applicationServerKey = Uint8Array.from(atob(config.public_key.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const value = subscription.toJSON();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) throw new Error('Please sign in again to save notification settings.');
  const { error } = await supabase.from('delivery_push_subscriptions').upsert({
    endpoint: value.endpoint,
    user_id: user.id,
    p256dh: value.keys?.p256dh,
    auth: value.keys?.auth,
    user_agent: navigator.userAgent.slice(0, 500),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'endpoint' });
  if (error) throw error;
}

async function disablePush() {
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();
  const { error } = await supabase.from('delivery_push_subscriptions').delete().eq('endpoint', endpoint);
  if (error) throw error;
}

export function wireDeliveryAgent() {
  const root = document.getElementById('app');
  if (!root || root.dataset.deliveryAgentWired) return;
  root.dataset.deliveryAgentWired = 'true';
  root.addEventListener('change', async event => {
    if (event.target.id !== 'agent-delivery-date') return;
    selectedDate = event.target.value || new Date().toLocaleDateString('en-CA');
    root.innerHTML = await renderDeliveryAgent();
  });
  root.addEventListener('click', async event => {
    const refreshButton = event.target.closest('[data-refresh-delivery-route]');
    if (refreshButton) {
      refreshButton.disabled = true;
      root.innerHTML = await renderDeliveryAgent();
      return;
    }
    const pushButton = event.target.closest('[data-push-toggle]');
    if (pushButton) {
      pushButton.disabled = true;
      try {
        if (pushButton.dataset.pushToggle === 'enable') await enablePush(pushButton);
        else await disablePush();
        notify(pushButton.dataset.pushToggle === 'enable' ? 'Push notifications enabled on this device' : 'Push notifications turned off on this device');
        root.innerHTML = await renderDeliveryAgent();
      } catch (error) {
        notify(error.message || 'Could not update notification settings.', { type: 'error' });
        pushButton.disabled = false;
      }
      return;
    }
    const completeRun = event.target.closest('[data-complete-run]');
    if (completeRun) {
      if (!window.confirm('Complete every remaining delivery and pickup on this route?')) return;
      completeRun.disabled = true;
      const { error } = await supabase.rpc('complete_delivery_run', { p_run_id: completeRun.dataset.completeRun });
      if (error) {
        completeRun.disabled = false;
        notify(error.message || 'Could not complete all tasks on this route.', { type: 'error' });
        return;
      }
      notify('All route tasks completed');
      root.innerHTML = await renderDeliveryAgent();
      window.dispatchEvent(new Event('carnix:data-changed'));
      return;
    }
    const failButton = event.target.closest('[data-stop-fail]');
    if (failButton) {
      const reason = await showPrompt(
        'Tell dispatch what happened (for example: clinic closed, nobody to receive, wrong address).',
        { title: 'Could not deliver', confirmLabel: 'Record failure', placeholder: 'Reason' },
      );
      if (reason === null) return;
      if (!String(reason).trim()) { notify('A short reason is needed so dispatch can act on it.', { type: 'error' }); return; }
      failButton.disabled = true;
      const { error } = await supabase.rpc('fail_delivery_stop', { p_stop_id: failButton.dataset.stopFail, p_reason: String(reason).trim() });
      if (error) {
        failButton.disabled = false;
        notify(isMissingRpcError(error)
          ? 'Recording a failed delivery needs the latest database update (sql/20261227091000_delivery_failure_and_stop_outcomes.sql).'
          : error.message || 'Could not record the failed delivery.', { type: 'error' });
        return;
      }
      notify('Delivery failure recorded. Dispatch has been told.');
      root.innerHTML = await renderDeliveryAgent();
      window.dispatchEvent(new Event('carnix:data-changed'));
      return;
    }
    const action = event.target.closest('[data-stop-action="complete"]');
    if (!action) return;
    action.disabled = true;
    const { error } = await supabase.rpc('update_delivery_stop_task', {
      p_stop_id: action.dataset.stopId,
      p_task_type: action.dataset.taskType,
      p_status: 'completed',
    });
    if (error) {
      action.disabled = false;
      notify(error.message || 'Could not update this stop.', { type: 'error' });
      return;
    }
    notify(action.dataset.taskType === 'delivery' ? 'Delivery marked delivered' : 'Pickup marked complete');
    root.innerHTML = await renderDeliveryAgent();
    window.dispatchEvent(new Event('carnix:data-changed'));
  });
}
