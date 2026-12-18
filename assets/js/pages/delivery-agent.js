import { supabase } from '../supabase.js?v=20261212-ui';
import { notify } from '../ui-feedback.js?v=20261212-1';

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
  const label = type === 'delivery' ? `Delivery · ${count} case${count === 1 ? '' : 's'}` : 'Clinic pickup';
  const finished = status === 'completed';
  return `<div class="delivery-agent-task ${finished ? 'is-complete' : ''}">
    <span class="delivery-task-label"><span class="delivery-task-check" aria-hidden="true">${finished ? '✓' : ''}</span><span><b>${label}</b><small>${finished ? 'Completed' : status === 'in-progress' ? 'In progress' : 'Assigned'}</small></span></span>
    ${finished ? '<span class="delivery-task-done">Done</span>' : `<div class="delivery-task-actions">${status !== 'in-progress' ? `<button class="btn-ghost" type="button" data-stop-action="start" data-stop-id="${esc(stop.stop_id)}" data-task-type="${type}" aria-label="Start ${type === 'delivery' ? 'delivery' : 'pickup'} for ${esc(stop.clinic_name || stop.doctor_name)}">Start</button>` : ''}<button class="btn-primary" type="button" data-stop-action="complete" data-stop-id="${esc(stop.stop_id)}" data-task-type="${type}" aria-label="${type === 'delivery' ? 'Mark delivery complete' : 'Mark pickup complete'} for ${esc(stop.clinic_name || stop.doctor_name)}">${type === 'delivery' ? 'Mark delivered' : 'Mark picked up'}</button></div>`}
  </div>`;
}

function renderStop(stop) {
  const url = mapUrl(stop);
  return `<article class="delivery-agent-stop"><div class="delivery-agent-stop-number">${String(stop.stop_order).padStart(2, '0')}</div>
    <div class="delivery-agent-stop-content"><header><div><span class="delivery-stop-clinic">${esc(stop.clinic_name || 'Clinic')}</span><h2>${esc(stop.doctor_name)}</h2></div>${url ? `<a class="delivery-map-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(stop.clinic_name || stop.doctor_name)} in Maps">Open in Maps ↗</a>` : ''}</header>
      ${stop.clinic_address ? `<p class="delivery-agent-address">${esc(stop.clinic_address)}</p>` : '<p class="delivery-agent-address delivery-no-address">Clinic location has not been added yet.</p>'}
      <div class="delivery-agent-tasks">${renderTask(stop, 'delivery', stop.delivery_status, Number(stop.delivery_case_count))}${renderTask(stop, 'pickup', stop.pickup_status, 0)}</div>
    </div></article>`;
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
  const completed = stops.reduce((total, stop) => total + Number(stop.delivery_status === 'completed') + Number(stop.pickup_status === 'completed'), 0);
  const totalTasks = stops.reduce((total, stop) => total + Number(Boolean(stop.delivery_status)) + Number(Boolean(stop.pickup_status)), 0);
  const pushSupported = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  const pushPermission = pushSupported ? Notification.permission : 'unsupported';
  const pushButton = !pushSupported
    ? '<p class="delivery-push-note">Push notifications are not available in this browser.</p>'
    : pushPermission === 'granted'
      ? '<button class="btn-ghost delivery-push-button" type="button" data-push-toggle="disable">Turn off notifications on this device</button>'
      : pushPermission === 'denied'
        ? '<p class="delivery-push-note">Notifications are blocked in this browser. Allow them in device settings to receive route alerts.</p>'
        : '<button class="btn-primary delivery-push-button" type="button" data-push-toggle="enable">Enable push notifications</button>';
  return `<section class="delivery-agent-page">
    <header class="delivery-agent-heading"><div><span class="page-kicker">YOUR ROUTE</span><h1>Deliveries &amp; pickups</h1><p>Just your assigned clinic stops for the selected day.</p></div><div class="delivery-agent-date-actions"><label class="delivery-date-picker"><span>Route date</span><input id="agent-delivery-date" type="date" value="${esc(selectedDate)}" /></label><button class="btn-ghost" type="button" data-refresh-delivery-route>Refresh route</button></div></header>
    <section class="delivery-agent-summary"><div><strong>${stops.length}</strong><span>clinic stop${stops.length === 1 ? '' : 's'}</span></div><div><strong>${completed}/${totalTasks}</strong><span>tasks completed</span></div><div class="delivery-agent-push">${pushButton}</div></section>
    ${stops.length ? [...runs.entries()].map(([runId, run]) => `<section class="delivery-agent-run" data-run-id="${esc(runId)}"><header><div><h2>${run.status === 'completed' ? 'Route completed' : run.status === 'in-progress' ? 'Route in progress' : 'Assigned route'}</h2><span>${run.stops.length} stop${run.stops.length === 1 ? '' : 's'}</span></div><span class="delivery-run-status">${esc(run.status.replace('-', ' '))}</span></header><div class="delivery-agent-stop-list">${run.stops.sort((a,b) => a.stop_order-b.stop_order).map(renderStop).join('')}</div></section>`).join('') : `<div class="delivery-agent-empty"><div aria-hidden="true">✓</div><h2>No route assigned</h2><p>No route is assigned for ${esc(selectedDate)}. Check the route date or refresh. Your route appears here after Dispatch saves an assignment to your account.</p></div>`}
    <p class="delivery-agent-privacy">This route shows clinic details and package counts only.</p>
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
    const action = event.target.closest('[data-stop-action]');
    if (!action) return;
    action.disabled = true;
    const status = action.dataset.stopAction === 'start' ? 'in-progress' : 'completed';
    const { error } = await supabase.rpc('update_delivery_stop_task', {
      p_stop_id: action.dataset.stopId,
      p_task_type: action.dataset.taskType,
      p_status: status,
    });
    if (error) {
      action.disabled = false;
      notify(error.message || 'Could not update this stop.', { type: 'error' });
      return;
    }
    notify(status === 'completed' ? (action.dataset.taskType === 'delivery' ? 'Delivery stop completed' : 'Pickup stop completed') : 'Stop marked in progress');
    root.innerHTML = await renderDeliveryAgent();
    window.dispatchEvent(new Event('carnix:data-changed'));
  });
}
