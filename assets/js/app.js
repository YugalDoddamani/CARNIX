import { supabase } from './supabase.js?v=20261212-ui';
import { initializeNotifications } from './notifications.js?v=20261218-global-drawer';
import { isDemoModeEnabled, renderDemoWorkbench, wireDemoWorkbench, getDemoState } from './demo-mode.js?v=20261217-demo-sandbox';
import { renderRouteSkeleton } from './skeletons.js?v=20261216-layout-skeletons';
import { renderPriceList, wirePriceList } from './pages/price-list.js?v=20261220-onyx-close';
import { renderCases, wireCases, renderNewCase, wireNewCase } from './pages/cases.js?v=20261220-day-tray-sort';
import { renderDashboard, wireDashboard } from './pages/dashboard.js?v=20261220-onyx-close';
import { renderBilling, wireBilling } from './pages/billing.js?v=20261220-smile-studio-short-link';
import { renderExpenses, wireExpenses } from './pages/expenses.js?v=20261220-onyx-close';
import { renderPL, wirePL } from './pages/pl.js?v=20261219-finance-report-ux';
import { renderInventory, wireInventory } from './pages/inventory.js?v=20261220-lab-stock-issues';
import { renderControlPanel, wireControlPanel } from './pages/control-panel.js?v=20261219-control-tabs';
import { renderDataTools, wireDataTools } from './pages/data-tools.js?v=20261220-onyx-dismiss';
import { renderProductionBoard, wireProductionBoard } from './pages/production-board.js?v=20261220-onyx-dismiss';
import { renderDispatch, wireDispatch } from './pages/dispatch.js?v=20261220-day-tray-sort';
import { renderTickets, wireTickets } from './pages/tickets.js?v=20261220-onyx-close';
import { renderActivityLog, wireActivityLog } from './pages/activity-log.js?v=20261220-onyx-dismiss';
import { renderDoctorDirectory, wireDoctorDirectory } from './pages/doctor-directory.js?v=20261220-doctor-fields-optional';
import { renderDeliveryAgent, wireDeliveryAgent } from './pages/delivery-agent.js?v=20261220-onyx-dismiss';

// The interface theme is a local preference; business data remains server-backed.
let savedTheme = 'light';
try { savedTheme = localStorage.getItem('carnix-theme') || 'light'; } catch {}
if (savedTheme === 'dark') document.documentElement.dataset.theme = 'dark';
else document.documentElement.dataset.theme = 'light';
const themeToggle = document.getElementById('theme-toggle');
function syncThemeControl() {
  const dark = document.documentElement.dataset.theme === 'dark';
  if (!themeToggle) return;
  themeToggle.innerHTML = `<svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#${dark ? 'sun' : 'moon'}"/></svg>`;
  themeToggle.setAttribute('aria-label', `Switch to ${dark ? 'light' : 'dark'} theme`);
  themeToggle.title = `Switch to ${dark ? 'light' : 'dark'} theme`;
}
syncThemeControl();
themeToggle?.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('carnix-theme', next); } catch {}
  syncThemeControl();
  window.dispatchEvent(new Event('carnix:theme-change'));
});

// ---------- Auth guard ----------
const { data: { session } } = await supabase.auth.getSession();
if (!session) {
  window.location.replace('/');
  throw new Error('Not authenticated');
}

// ---------- Profile ----------
const { data: profile, error: profileError } = await supabase
  .from('users')
  .select('name, role, email')
  .eq('id', session.user.id)
  .maybeSingle();

if (profileError) console.error('Profile fetch error:', profileError);

const user = profile ?? {
  name: session.user.email,
  role: 'tech',
  email: session.user.email,
};
const roleLabel = ({ admin: 'Admin', management: 'Management', tech: 'Technician', reception: 'Reception', dispatcher: 'Dispatcher', delivery_agent: 'Delivery Agent' })[user.role] || user.role;

document.body.classList.toggle('is-admin', user.role === 'admin');
document.body.classList.toggle('is-management', user.role === 'management');
document.body.classList.toggle('is-tech', user.role === 'tech');
document.body.classList.toggle('can-manage-operations', ['admin', 'management'].includes(user.role));
document.body.classList.toggle('is-reception', user.role === 'reception');
document.body.classList.toggle('is-dispatch-operator', ['admin', 'management', 'reception', 'dispatcher'].includes(user.role));
document.body.classList.toggle('is-delivery-agent', user.role === 'delivery_agent');
document.body.classList.toggle('can-enter-cases', ['admin', 'management', 'reception'].includes(user.role));
document.body.dataset.role = user.role;
initializeNotifications({ id: session.user.id, role: user.role });
if (user.role !== 'admin' && isDemoModeEnabled()) setDemoModeEnabled(false);

function syncDemoChrome(enabled = isDemoModeEnabled()) {
  document.body.classList.toggle('demo-mode-on', enabled);
  const chip = document.getElementById('workspace-mode-chip');
  const demoLink = document.getElementById('workspace-demo-link');
  if (chip) chip.innerHTML = enabled ? '<span class="demo-mode-dot"></span> DEMO SANDBOX' : '<span class="live-dot"></span> Lab workspace';
  if (demoLink) demoLink.hidden = !enabled;
}
syncDemoChrome();
window.addEventListener('carnix:demo-mode-changed', event => syncDemoChrome(Boolean(event.detail?.enabled)));

const mobileMoreToggle = document.getElementById('mobile-more-toggle');
const mobileMoreMenu = document.getElementById('mobile-more-menu');
function setMobileMoreOpen(open) {
  if (!mobileMoreToggle || !mobileMoreMenu) return;
  mobileMoreMenu.hidden = !open;
  mobileMoreToggle.setAttribute('aria-expanded', String(open));
  if (open) mobileMoreMenu.querySelector('a:not([hidden])')?.focus();
}
mobileMoreToggle?.addEventListener('click', () => {
  setMobileMoreOpen(mobileMoreMenu?.hidden ?? true);
});
document.addEventListener('click', event => {
  if (mobileMoreMenu && !mobileMoreMenu.hidden && !event.target.closest('#mobile-more-menu, #mobile-more-toggle')) setMobileMoreOpen(false);
});
document.addEventListener('keydown', event => {
  if (!mobileMoreMenu || mobileMoreMenu.hidden) return;
  if (event.key === 'Escape') {
    setMobileMoreOpen(false);
    mobileMoreToggle?.focus();
    return;
  }
  const items = [...mobileMoreMenu.querySelectorAll('[role="menuitem"]')]
    .filter(item => getComputedStyle(item).display !== 'none');
  if (!items.length) return;
  const current = items.indexOf(document.activeElement);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(current + step + items.length) % items.length].focus();
  } else if (event.key === 'Home') {
    event.preventDefault(); items[0].focus();
  } else if (event.key === 'End') {
    event.preventDefault(); items[items.length - 1].focus();
  }
});
window.addEventListener('hashchange', () => setMobileMoreOpen(false));

const userInfoEl = document.getElementById('user-info');
if (userInfoEl) {
  userInfoEl.innerHTML = `
    <div>Signed in as</div>
    <strong style="color:var(--text);">${escapeHtml(user.name)}</strong>
    <div>Role: ${escapeHtml(roleLabel)}</div>
  `;
}

// ---------- Routes ----------
const routes = {
  '':           { title: 'Overview',  render: renderDashboard },
  'cases':      { title: 'Cases',      render: renderCases },
  'cases/new':  { title: 'New Case',   render: renderNewCase, caseEntryOnly: true },
  'production':  { title: 'Production', render: renderProductionBoard },
  'dispatch':    { title: 'Dispatch planning', render: renderDispatch, dispatchOnly: true },
  'delivery':    { title: 'My deliveries', render: renderDeliveryAgent, deliveryAgentOnly: true },
  'demo':        { title: 'Demo Workbench', render: renderDemoWorkbench, adminOnly: true },
  'doctor-directory': { title: 'Doctor directory', render: renderDoctorDirectory, managementOnly: true },
  'tickets':       { title: 'Issue tickets', render: renderTickets },
  'billing':       { title: 'Invoices',            render: renderBilling,     managementOnly: true },
  'expenses':   { title: 'Expenses',   render: renderExpenses,   managementOnly: true },
  'pl':            { title: 'Financial Reports',    render: renderPL,          managementOnly: true },
  'price-list':    { title: 'Price List',          render: renderPriceList,   adminOnly: true },
  'inventory':     { title: 'Inventory',           render: renderInventory },
  'control-panel': { title: 'Control Panel',      render: renderControlPanel, adminOnly: true },
  'data-tools':    { title: 'Import & Export',     render: renderDataTools,    adminOnly: true },
  'activity-log':  { title: 'Activity log',         render: renderActivityLog, adminOnly: true },
};

function currentRoute() {
  return window.location.hash.replace(/^#\/?/, '').split('?')[0];
}

async function refreshTicketBadges() {
  if (user.role === 'tech') return;
  const badges = [...document.querySelectorAll('[data-ticket-count]')];
  if (!badges.length) return;
  try {
    const { count, error } = await supabase.from('issue_tickets')
      .select('id', { count: 'exact', head: true })
      .in('status', ['open', 'in-progress']);
    if (error) return;
    for (const badge of badges) {
      const total = Number(count) || 0;
      badge.textContent = total > 99 ? '99+' : String(total);
      badge.hidden = total === 0;
      badge.setAttribute('aria-label', `${total} open tickets`);
    }
  } catch (error) {
    console.warn('Issue ticket badge refresh failed:', error);
  }
}
setInterval(refreshTicketBadges, 60000);
window.addEventListener('carnix:tickets-changed', refreshTicketBadges);

// ---------- Progress bar helpers ----------
function progressStart() {
  const bar = document.getElementById('route-progress');
  if (!bar) return;
  bar.classList.remove('done');
  bar.classList.remove('active');
  void bar.offsetWidth; // force reflow so transition restarts
  bar.classList.add('active');
}
function progressDone() {
  const bar = document.getElementById('route-progress');
  if (!bar) return;
  bar.classList.remove('active');
  bar.classList.add('done');
}

// ---------- Navigate ----------
async function navigate() {
  const key = currentRoute();
  const route = routes[key] ?? routes[''];
  refreshTicketBadges();

  if (isDemoModeEnabled() && !['demo', 'control-panel'].includes(key)) {
    window.location.hash = '#/demo';
    return;
  }
  if (key === 'demo' && !isDemoModeEnabled()) {
    window.location.hash = '#/control-panel';
    return;
  }

 

  if (user.role === 'delivery_agent' && key !== 'delivery') {
    window.location.hash = '#/delivery';
    return;
  }
  if (user.role === 'tech' && !['production','inventory'].includes(key)) {
    window.location.hash = '#/production';
    return;
  }
  if (route.deliveryAgentOnly && user.role !== 'delivery_agent') {
    window.location.hash = '#/';
    return;
  }
  if (route.adminOnly && user.role !== 'admin') {
    window.location.hash = '';
    return;
  }
  if (route.managementOnly && !['admin', 'management'].includes(user.role)) {
    window.location.hash = '';
    return;
  }
  if (route.dispatchOnly && !['admin', 'management', 'reception', 'dispatcher'].includes(user.role)) {
    window.location.hash = '#/production';
    return;
  }
  if (route.caseEntryOnly && !['admin', 'management', 'reception'].includes(user.role)) {
    window.location.hash = '#/cases';
    return;
  }

  const titleEl = document.getElementById('page-title');
  if (titleEl) titleEl.textContent = route.title;
  document.body.dataset.route = key || 'dashboard';

  const main = document.getElementById('app');
  if (!main) { console.error('Routing failed: #app not found.'); return; }

  document.querySelectorAll('.nav-item, .bottom-nav-item, .mobile-more-link').forEach(el => {
    const routeAttr = el.getAttribute('href')?.replace(/^#\/?/, '');
    const activeRoute = key === 'cases/new' ? 'cases/new' : key.startsWith('cases/') ? 'cases' : key;
    el.classList.toggle('active', routeAttr === activeRoute);
    if (routeAttr === activeRoute) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  mobileMoreToggle?.classList.toggle('active', ['cases/new', 'dispatch', 'delivery', 'doctor-directory', 'tickets', 'expenses', 'price-list', 'control-panel', 'data-tools', 'activity-log', 'pl', 'demo'].includes(key));

  progressStart();
  const caseDetail = key === 'production' && new URLSearchParams(window.location.hash.split('?')[1] || '').has('case');
  main.innerHTML = renderRouteSkeleton(key, { caseDetail });

  try {
    const html = await route.render(user);
    main.innerHTML = html;

    if (key === 'price-list') wirePriceList();
    if (key === 'cases')      wireCases();
    if (key === 'cases/new')  wireNewCase();
    if (key === 'production') wireProductionBoard();
    if (key === 'dispatch') wireDispatch();
    if (key === 'delivery') wireDeliveryAgent();
    if (key === 'doctor-directory') wireDoctorDirectory();
    if (key === 'tickets') wireTickets();
    if (key === '')           wireDashboard();
     if (key === 'billing')    wireBilling();  
     if (key === 'expenses')   wireExpenses();
     if (key === 'pl')         wirePL();
     if (key === 'inventory')  wireInventory();
     if (key === 'control-panel') wireControlPanel();
     if (key === 'demo') wireDemoWorkbench();
     if (key === 'data-tools') wireDataTools();
     if (key === 'activity-log') wireActivityLog();
    await refreshWorkspaceContext(key);
  } catch (err) {
    console.error('Page render error:', err);
    main.innerHTML = `<p style="color:var(--danger)">Error loading page: ${escapeHtml(err.message)}</p>`;
  } finally {
    progressDone();
  }
}

const workspaceAssistant = document.getElementById('workspace-assistant');
const assistantToggle = document.getElementById('workspace-assistant-toggle');
const assistantClose = document.getElementById('workspace-assistant-close');
const refreshControl = document.getElementById('workspace-refresh');
const contextContent = document.getElementById('workspace-context-content');
let refreshHasEdits = false;
let assistantIsOpen = true;
try {
  const savedAssistantState = localStorage.getItem('carnix-assistant-state');
  assistantIsOpen = savedAssistantState ? savedAssistantState === 'open' : true;
} catch { assistantIsOpen = true; }
function setAssistantOpen(open) {
  assistantIsOpen = Boolean(open);
  document.body.classList.toggle('workspace-context-open', assistantIsOpen);
  document.body.classList.toggle('workspace-context-collapsed', !assistantIsOpen);
  assistantToggle?.setAttribute('aria-expanded', String(assistantIsOpen));
  if (assistantToggle) assistantToggle.title = assistantIsOpen ? 'Collapse production tools' : 'Open production tools';
  try { localStorage.setItem('carnix-assistant-state', assistantIsOpen ? 'open' : 'collapsed'); } catch {}
}
setAssistantOpen(assistantIsOpen);
assistantToggle?.addEventListener('click', () => setAssistantOpen(!assistantIsOpen));
assistantClose?.addEventListener('click', () => setAssistantOpen(false));

const productionStages = [
  { key: 'to-start', label: 'To start', icon: 'folder', statuses: ['in-queue','received','returned'] },
  { key: 'in-production', label: 'In production', icon: 'production', statuses: ['in-production'] },
  { key: 'quality-check', label: 'Quality check', icon: 'check', statuses: ['quality-check'] },
  { key: 'dispatch', label: 'Ready for dispatch', icon: 'tray', statuses: ['ready-for-dispatch'] },
];
async function refreshWorkspaceContext(routeKey = currentRoute()) {
  if (!contextContent || !workspaceAssistant) return;
  const hasTools = routeKey === 'production';
  document.body.classList.toggle('workspace-tools-unavailable', !hasTools);
  if (!hasTools) {
    contextContent.replaceChildren();
    const collapsedTools = document.getElementById('workspace-collapsed-tools');
    if (collapsedTools) collapsedTools.replaceChildren();
    return;
  }
  const role = document.body.dataset.role;
  const routeParams = new URLSearchParams(window.location.hash.split('?')[1] || '');
  const requestedStage = routeParams.get('stage') || (routeParams.has('qc-review') ? 'quality-check' : 'to-start');
  try {
    let counts = {};
    if (role === 'tech') {
      const { data, error } = await supabase.rpc('get_my_production_work');
      if (error) throw error;
      const open = (data || []).filter(task => task.task_status !== 'completed');
      counts = { 'to-start': open.length, 'in-production': open.filter(task => task.task_status === 'in-progress').length, 'quality-check': open.filter(task => task.task_status === 'blocked').length, dispatch: 0 };
    } else {
      const results = await Promise.all(productionStages.map(stage => supabase.from('cases').select('id', { count: 'exact', head: true }).in('status', stage.statuses)));
      const failed = results.find(result => result.error);
      if (failed) throw failed.error;
      counts = Object.fromEntries(productionStages.map((stage,index) => [stage.key, results[index].count || 0]));
    }
    const title = document.getElementById('workspace-assistant-title');
    if (title) title.textContent = role === 'tech' ? 'My work tools' : 'Production tools';
    const tagline = workspaceAssistant.querySelector('.workspace-assistant-head p');
    if (tagline) tagline.textContent = role === 'tech' ? 'Your assigned work at a glance.' : 'Queue counts and stage shortcuts.';
    const canDispatch = ['admin', 'management', 'dispatcher'].includes(role);
    const visibleStages = role === 'tech' ? productionStages.slice(0, 1) : canDispatch ? productionStages : productionStages.slice(0, 3);
    const panelStageHref = stage => stage.key === 'dispatch' ? '#/dispatch' : `#/production?stage=${stage.key}`;
    contextContent.innerHTML = `<div class="workspace-context-stats" aria-label="Production queue counts">${visibleStages.map(stage => `<div class="workspace-context-stat"><span>${stage.label}</span><strong>${Number(counts[stage.key]) || 0}</strong></div>`).join('')}</div><nav class="workspace-tool-links" aria-label="Production stage shortcuts">${visibleStages.map((stage,index) => `<a class="workspace-tool-link ${requestedStage === stage.key ? 'is-active' : ''}" href="${panelStageHref(stage)}" ${requestedStage === stage.key ? 'aria-current="step"' : ''}><span class="workspace-tool-number">0${index + 1}</span><span>${stage.label}</span><b>${Number(counts[stage.key]) || 0}</b><span class="workspace-tool-arrow" aria-hidden="true">${stage.key === 'dispatch' ? '↗' : '›'}</span></a>`).join('')}</nav>${role === 'tech' ? '<p class="workspace-tool-note">Your assigned tasks are listed in My Work.</p>' : '<p class="workspace-tool-note">Select cases in Quality check, then pass them together or open the issue review page.</p>'}`;
    const collapsedTools = document.getElementById('workspace-collapsed-tools');
    if (collapsedTools) collapsedTools.innerHTML = visibleStages.map(stage => `<a class="workspace-collapsed-tool ${requestedStage === stage.key ? 'is-active' : ''}" href="${panelStageHref(stage)}" aria-label="${stage.label}: ${Number(counts[stage.key]) || 0}" title="${stage.label} · ${Number(counts[stage.key]) || 0}" ${requestedStage === stage.key ? 'aria-current="step"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#${stage.icon}"/></svg><span class="workspace-collapsed-count">${Number(counts[stage.key]) || 0}</span></a>`).join('');
  } catch (error) {
    contextContent.innerHTML = '<p class="workspace-context-error">Could not load production queue counts. Refresh to try again.</p>';
    console.warn('Production tools refresh failed:', error);
  }
}

const appRoot = document.getElementById('app');
appRoot?.addEventListener('input', event => { if (event.target.closest('form')) refreshHasEdits = true; });
appRoot?.addEventListener('change', event => { if (event.target.closest('form')) refreshHasEdits = true; });
appRoot?.addEventListener('carnix:unsaved-changes', event => { refreshHasEdits = Boolean(event.detail?.dirty); });
appRoot?.addEventListener('submit', () => { refreshHasEdits = false; }, true);
refreshControl?.addEventListener('click', async () => {
  if (refreshHasEdits && !window.confirm('Refreshing will discard unsaved form changes. Continue?')) return;
  refreshHasEdits = false;
  if (refreshControl) { refreshControl.disabled = true; refreshControl.classList.add('is-refreshing'); }
  try { await navigate(); }
  finally { if (refreshControl) { refreshControl.disabled = false; refreshControl.classList.remove('is-refreshing'); } }
});
window.addEventListener('carnix:data-changed', () => refreshWorkspaceContext());
window.addEventListener('hashchange', () => { refreshHasEdits = false; navigate(); });
navigate();


// ---------- Logout ----------
document.getElementById('logout-btn')?.addEventListener('click', async () => {
  if (!window.confirm('Are you sure you want to sign out of CARNIX?')) return;
  const button = document.getElementById('logout-btn');
  if (button) button.disabled = true;
  try {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    window.location.replace('/');
  } catch (error) {
    if (button) button.disabled = false;
    window.alert(`Unable to sign out: ${error.message || 'Please try again.'}`);
  }
});

// Auto-logout on session expiry
supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'SIGNED_OUT' || !session) {
    window.location.replace('/');
  }
});

// ---------- Utilities ----------
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}
