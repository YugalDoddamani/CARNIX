import { supabase } from '../supabase.js?v=20261212-ui';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const formatTime = value => value ? new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
const readable = value => String(value || 'Case update').replaceAll('.', ' ').replaceAll('_', ' ').replace(/\b\w/g, char => char.toUpperCase());

export async function renderNotifications() {
  const { data, error } = await supabase.from('case_events')
    .select('id,case_id,event_type,happened_at,payload,cases(doctor_name,patient_identifier,delivery_date,status)')
    .order('happened_at', { ascending: false }).limit(150);
  if (error) throw error;
  return `<section class="notifications-page"><header class="ops-page-heading"><div><h1>Notifications</h1><p>Case and dispatch updates are generated automatically from workflow changes.</p></div></header><ol class="notification-list">${(data || []).map(event => {
    const record = event.cases || {};
    const title = readable(event.event_type);
    const detail = event.payload?.to ? `${readable(event.payload.to)}` : event.payload?.status ? readable(event.payload.status) : '';
    return `<li><span class="notification-dot" aria-hidden="true"></span><div><b>${escape(title)}</b><p>${escape(record.patient_identifier || record.doctor_name || 'Case')} ${detail ? `· ${escape(detail)}` : ''}${record.delivery_date ? ` · due ${escape(record.delivery_date)}` : ''}</p><small>${formatTime(event.happened_at)}</small></div><a class="btn-ghost" href="#/cases">Open case</a></li>`;
  }).join('') || '<li class="empty-row">No case notifications yet.</li>'}</ol></section>`;
}
