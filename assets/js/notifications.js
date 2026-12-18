import { supabase } from './supabase.js?v=20261212-ui';

const REFRESH_MS = 45_000;
const RECENT_DAYS = 30;
let currentUser = null;
let items = [];
let lastSeenAt = 0;
let refreshInFlight = false;
let refreshTimer = null;
let closeTimer = null;
let returnFocus = null;

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const formatDate = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};
const dateOnly = value => {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? 'an upcoming route' : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
const seenStorageKey = () => `carnix-notifications-seen-${currentUser?.id || 'user'}`;

function readLastSeen() {
  try { lastSeenAt = Number(localStorage.getItem(seenStorageKey())) || 0; }
  catch { lastSeenAt = 0; }
}

function markSeenNow() {
  lastSeenAt = Date.now();
  try { localStorage.setItem(seenStorageKey(), String(lastSeenAt)); } catch {}
  updateBadge();
}

function updateBadge() {
  const badge = document.getElementById('notifications-count');
  const trigger = document.getElementById('notifications-trigger');
  const unread = items.filter(item => item.timestampMs > lastSeenAt).length;
  if (badge) {
    badge.hidden = unread === 0;
    badge.textContent = unread > 99 ? '99+' : String(unread);
  }
  trigger?.setAttribute('aria-label', unread ? `Open notifications, ${unread} unread` : 'Open notifications');
}

function collectItems(ticketRows, deliveryRows, agentNames) {
  const feed = [];
  for (const ticket of ticketRows) {
    const active = ['open', 'in-progress'].includes(ticket.status);
    const recentlyRaised = Date.now() - new Date(ticket.created_at).getTime() < 7 * 24 * 60 * 60 * 1000;
    const timestamp = ticket.updated_at || ticket.created_at;
    const category = ({ stock: 'Stock', case: 'Case', equipment: 'Equipment', application: 'Application', other: 'Other' })[ticket.category] || 'Issue';
    const statusLabel = ticket.status.replace('-', ' ');
    feed.push({
      id: `ticket:${ticket.id}`,
      type: 'ticket',
      title: ticket.status === 'open' ? (recentlyRaised ? 'New issue ticket raised' : 'Open issue needs attention') : active ? 'Issue needs attention' : 'Issue ticket updated',
      detail: `${ticket.ticket_code} · ${ticket.title}${ticket.creator_name ? ` · Raised by ${ticket.creator_name}` : ''}`,
      timestamp,
      timestampMs: new Date(timestamp).getTime() || 0,
      status: statusLabel,
      category,
      priority: ticket.priority,
      action: active,
      actionLabel: 'Review ticket',
      href: ['tech', 'delivery_agent'].includes(currentUser?.role) ? '' : '#/tickets',
    });
  }
  for (const route of deliveryRows) {
    const timestamp = route.updated_at;
    const agent = agentNames.get(route.agent_id);
    const completed = route.status === 'completed';
    const title = completed ? 'Delivery completed' : route.status === 'in-progress' ? 'Delivery in progress' : 'Agent route assigned';
    const detail = completed
      ? `${dateOnly(route.delivery_date)} route${agent ? ` · ${agent}` : ''} is complete.`
      : route.status === 'in-progress'
        ? `${dateOnly(route.delivery_date)} route${agent ? ` · ${agent}` : ''} is underway.`
        : `${dateOnly(route.delivery_date)} route${agent ? ` · ${agent}` : ''} is awaiting departure.`;
    feed.push({
      id: `delivery:${route.id}`,
      type: 'delivery',
      title,
      detail,
      timestamp,
      timestampMs: new Date(timestamp).getTime() || 0,
      status: route.status.replace('-', ' '),
      action: false,
      actionLabel: currentUser?.role === 'delivery_agent' ? 'Open my route' : 'Open dispatch',
      href: currentUser?.role === 'tech' ? '' : currentUser?.role === 'delivery_agent' ? '#/delivery' : '#/dispatch',
    });
  }
  return feed.filter(item => Number.isFinite(item.timestampMs)).sort((a, b) => b.timestampMs - a.timestampMs);
}

function renderItems(loadError = false) {
  const list = document.getElementById('notifications-list');
  const summary = document.getElementById('notifications-summary');
  if (!list) return;
  const openIssues = items.filter(item => item.type === 'ticket' && item.action).length;
  if (summary) summary.textContent = `${openIssues} open issue${openIssues === 1 ? '' : 's'} · ${items.length} recent update${items.length === 1 ? '' : 's'}`;
  if (!items.length) {
    list.innerHTML = `<div class="notifications-empty"><b>You're all caught up</b><span>${loadError ? 'Some updates could not be loaded. Try refreshing.' : 'New tickets and completed deliveries will appear here.'}</span></div>`;
    return;
  }
  const rows = items.map(item => {
    const unread = item.timestampMs > lastSeenAt;
    const symbol = item.type === 'ticket' ? '!' : item.status === 'completed' ? '✓' : '↗';
    const action = item.href ? `<a class="notification-action" href="${item.href}" data-notification-nav>${item.actionLabel} →</a>` : '';
    return `<article class="notification-item ${unread ? 'is-unread' : ''} ${item.action ? 'is-action' : ''}">
      <span class="notification-symbol" aria-hidden="true">${symbol}</span>
      <div class="notification-copy"><header><b>${escapeHtml(item.title)}</b><time datetime="${escapeHtml(item.timestamp)}">${escapeHtml(formatDate(item.timestamp))}</time></header>
        <p>${escapeHtml(item.detail)}</p>
        <div class="notification-meta"><span class="notification-pill ${item.priority === 'high' ? 'is-high' : ''}">${escapeHtml(item.category || 'Delivery')}</span><span class="notification-pill">${escapeHtml(item.status)}</span>${item.priority === 'high' ? '<span class="notification-pill is-high">High priority</span>' : ''}</div>${action}
      </div>
    </article>`;
  }).join('');
  list.innerHTML = `${loadError ? '<p class="notifications-partial-note">Some notification sources could not be refreshed.</p>' : ''}${rows}`;
}

export async function refreshNotifications() {
  if (refreshInFlight || !currentUser) return;
  refreshInFlight = true;
  const cutoff = new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  try {
    const [activeTickets, recentTickets, routes] = await Promise.all([
      supabase.from('issue_tickets').select('id,ticket_code,title,category,priority,status,creator_name,created_at,updated_at').in('status', ['open', 'in-progress']).order('updated_at', { ascending: false }).limit(40),
      supabase.from('issue_tickets').select('id,ticket_code,title,category,priority,status,creator_name,created_at,updated_at').gte('created_at', cutoff).order('created_at', { ascending: false }).limit(40),
      supabase.from('delivery_runs').select('id,delivery_date,status,updated_at,agent_id').neq('status', 'cancelled').gte('updated_at', cutoff).order('updated_at', { ascending: false }).limit(40),
    ]);
    const issueError = activeTickets.error || recentTickets.error;
    const deliveryError = routes.error;
    const ticketMap = new Map();
    for (const ticket of [...(activeTickets.data || []), ...(recentTickets.data || [])]) ticketMap.set(ticket.id, ticket);
    const routeRows = routes.data || [];
    const agentIds = [...new Set(routeRows.map(route => route.agent_id).filter(Boolean))];
    let agentNames = new Map();
    if (agentIds.length) {
      const { data } = await supabase.from('users').select('id,name').in('id', agentIds);
      agentNames = new Map((data || []).map(agent => [agent.id, agent.name]));
    }
    items = collectItems([...ticketMap.values()], routeRows, agentNames).slice(0, 80);
    renderItems(Boolean(issueError || deliveryError));
    updateBadge();
  } catch (error) {
    console.warn('Notification feed refresh failed:', error);
    renderItems(true);
    updateBadge();
  } finally {
    refreshInFlight = false;
  }
}

function closePanel(restore = true) {
  const panel = document.getElementById('notifications-panel');
  const scrim = document.getElementById('notifications-scrim');
  const trigger = document.getElementById('notifications-trigger');
  if (!panel || panel.hidden) return;
  panel.classList.remove('is-open');
  scrim?.classList.remove('is-open');
  panel.setAttribute('aria-hidden', 'true');
  trigger?.setAttribute('aria-expanded', 'false');
  document.body.classList.remove('notifications-open');
  if (closeTimer) window.clearTimeout(closeTimer);
  closeTimer = window.setTimeout(() => { panel.hidden = true; if (scrim) scrim.hidden = true; closeTimer = null; }, 250);
  if (restore) returnFocus?.focus();
}

async function openPanel() {
  const panel = document.getElementById('notifications-panel');
  const scrim = document.getElementById('notifications-scrim');
  const trigger = document.getElementById('notifications-trigger');
  if (!panel || !scrim || !trigger) return;
  if (closeTimer) { window.clearTimeout(closeTimer); closeTimer = null; }
  returnFocus = document.activeElement;
  panel.hidden = false;
  scrim.hidden = false;
  panel.setAttribute('aria-hidden', 'false');
  trigger.setAttribute('aria-expanded', 'true');
  document.body.classList.add('notifications-open');
  requestAnimationFrame(() => { panel.classList.add('is-open'); scrim.classList.add('is-open'); });
  markSeenNow();
  await refreshNotifications();
  document.getElementById('notifications-close')?.focus();
}

function wirePanel() {
  const trigger = document.getElementById('notifications-trigger');
  const panel = document.getElementById('notifications-panel');
  const scrim = document.getElementById('notifications-scrim');
  trigger?.addEventListener('click', () => panel?.classList.contains('is-open') ? closePanel(false) : openPanel());
  document.getElementById('notifications-close')?.addEventListener('click', () => closePanel());
  scrim?.addEventListener('click', () => closePanel());
  document.getElementById('notifications-refresh')?.addEventListener('click', () => refreshNotifications());
  panel?.addEventListener('click', event => {
    if (event.target.closest('[data-notification-nav]')) closePanel(false);
  });
  document.addEventListener('keydown', event => {
    if (!panel || panel.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); closePanel(); return; }
    if (event.key !== 'Tab') return;
    const focusable = [...panel.querySelectorAll('button:not([disabled]),a[href]')];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
}

export function initializeNotifications(user) {
  if (!document.getElementById('notifications-panel') || !user?.id) return;
  currentUser = { id: user.id, role: user.role };
  readLastSeen();
  wirePanel();
  refreshNotifications();
  window.addEventListener('carnix:tickets-changed', refreshNotifications);
  window.addEventListener('carnix:data-changed', refreshNotifications);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshNotifications(); });
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = window.setInterval(refreshNotifications, REFRESH_MS);
}
