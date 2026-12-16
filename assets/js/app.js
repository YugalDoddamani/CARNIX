import { supabase } from './supabase.js?v=20261212-ui';
import { renderPriceList, wirePriceList } from './pages/price-list.js?v=20261212-modal-system-1';
import { renderCases, wireCases, renderNewCase, wireNewCase } from './pages/cases.js?v=20261216-management';
import { renderDashboard, wireDashboard } from './pages/dashboard.js?v=20261213-capacity';
import { renderBilling, wireBilling } from './pages/billing.js?v=20261212-invoice-downloads-1';
import { renderExpenses, wireExpenses } from './pages/expenses.js?v=20261212-modal-system-1';
import { renderPL, wirePL } from './pages/pl.js?v=20261212-ui';
import { renderInventory, wireInventory } from './pages/inventory.js?v=20261216-management';
import { renderControlPanel, wireControlPanel } from './pages/control-panel.js?v=20261216-management';
import { renderDataTools, wireDataTools } from './pages/data-tools.js?v=20261212-modal-system-1';
import { renderProductionBoard, wireProductionBoard } from './pages/production-board.js?v=20261216-management';
import { renderDispatch, wireDispatch } from './pages/dispatch.js?v=20261216-management';
import { renderTickets, wireTickets } from './pages/tickets.js?v=20261216-ticket-workspace';
import { renderActivityLog, wireActivityLog } from './pages/activity-log.js?v=20261212-activity-log-1';

// ============================================================
// Skeleton loaders — one per route
// ============================================================
function repeat(n, html) {
  return Array.from({ length: n }, () => html).join('');
}

function skeletonFor(key) {
  // Shared page header
  const header = `
    <div class="sk-page-header">
      <div class="sk sk-line-lg sk-w-25"></div>
      <div class="sk sk-pill"></div>
    </div>
  `;

  const kpiRow = `
    <div class="sk-kpi-row">
      ${repeat(4, `
        <div class="sk-kpi">
          <div class="sk sk-line-sm"></div>
          <div class="sk sk-line-lg"></div>
          <div class="sk sk-line-sm sk-w-40"></div>
        </div>
      `)}
    </div>
  `;

  const tableRows = (cols = 5, rows = 6) => `
    <div class="sk-table">
      <div class="sk-table-head">
        ${repeat(cols, '<div class="sk sk-line-sm"></div>')}
        <div></div>
      </div>
      ${repeat(rows, `
        <div class="sk-table-row">
          ${repeat(cols, '<div class="sk sk-line"></div>')}
          <div class="sk sk-circle" style="width:20px;height:20px"></div>
        </div>
      `)}
    </div>
  `;

  const listRows = (rows = 5) => `
    <div class="sk-list">
      ${repeat(rows, `
        <div class="sk-list-row">
          <div class="sk-list-left">
            <div class="sk sk-line-sm"></div>
            <div class="sk sk-line"></div>
          </div>
          <div class="sk sk-pill" style="width:80px"></div>
        </div>
      `)}
    </div>
  `;

  // ---- Per-route layout ----
  switch (key) {
    case '':
      return `
        <div class="sk-page">
          ${header}
          ${kpiRow}
          <div class="sk-dash-main">
            <div class="sk-chart-box">
              <div class="sk sk-line" style="width:120px"></div>
              <div class="sk sk-box sk-chart-area"></div>
            </div>
            <div class="sk-snapshot-col">
              ${repeat(4, `
                <div class="sk-snapshot-item">
                  <div class="sk sk-line-sm"></div>
                  <div class="sk sk-line-lg"></div>
                </div>
              `)}
            </div>
          </div>
          ${listRows(4)}
          <div class="sk-two-col">
            <div class="sk-card sk-stack">
              <div class="sk sk-line" style="width:140px"></div>
              ${repeat(3, '<div class="sk sk-line sk-w-75"></div>')}
            </div>
            <div class="sk-card sk-stack">
              <div class="sk sk-line" style="width:100px"></div>
              ${repeat(3, '<div class="sk sk-line sk-w-75"></div>')}
            </div>
          </div>
        </div>
      `;

    case 'cases':
      return `
        <div class="sk-page">
          ${header}
          ${kpiRow}
          <div class="sk-toolbar">
            ${repeat(5, '<div class="sk sk-pill"></div>')}
            <div class="sk sk-pill wide" style="margin-left:auto"></div>
          </div>
          ${tableRows(6, 8)}
        </div>
      `;

    case 'cases/new':
      return `
        <div class="sk-page">
          ${header}
          <div class="sk-card sk-stack">
            <div class="sk sk-line" style="width:120px"></div>
            <div class="sk sk-box" style="height:56px"></div>
            <div class="sk sk-box" style="height:56px"></div>
            <div class="sk sk-box" style="height:56px"></div>
          </div>
          <div class="sk-card sk-stack">
            <div class="sk sk-line" style="width:80px"></div>
            <div class="sk sk-box" style="height:120px"></div>
          </div>
        </div>
      `;

    case 'production':
      return `<div class="sk-page">${header}${kpiRow}<div class="sk-two-col">${repeat(4, '<div class="sk-card sk-stack"><div class="sk sk-line"></div><div class="sk sk-box" style="height:140px"></div></div>')}</div></div>`;

    case 'billing':
      return `
        <div class="sk-page">
          <div class="sk-card">
            <div class="sk-kpi-row">
              ${repeat(3, '<div class="sk sk-box" style="height:56px"></div>')}
              <div class="sk sk-box" style="height:56px"></div>
            </div>
          </div>
          <div class="sk-card sk-stack">
            <div class="sk sk-line" style="width:100px"></div>
            ${tableRows(5, 3)}
          </div>
          ${listRows(4)}
        </div>
      `;

    case 'expenses':
      return `
        <div class="sk-page">
          ${header}
          ${kpiRow}
          <div class="sk-toolbar">
            ${repeat(6, '<div class="sk sk-pill"></div>')}
            <div class="sk sk-pill wide" style="margin-left:auto"></div>
          </div>
          ${tableRows(6, 6)}
        </div>
      `;

    case 'pl':
      return `
        <div class="sk-page">
          ${header}
          ${kpiRow}
          <div class="sk-chart-box">
            <div class="sk sk-line" style="width:160px"></div>
            <div class="sk sk-box" style="height:260px"></div>
          </div>
          <div class="sk-two-col">
            <div class="sk-card sk-stack">
              <div class="sk sk-line" style="width:140px"></div>
              ${repeat(6, '<div class="sk sk-line"></div>')}
            </div>
            <div class="sk-card sk-stack">
              <div class="sk sk-line" style="width:120px"></div>
              ${repeat(4, '<div class="sk sk-line sk-w-75"></div>')}
            </div>
          </div>
        </div>
      `;

    case 'inventory':
      return `
        <div class="sk-page">
          ${header}
          ${kpiRow}
          <div class="sk-toolbar">
            ${repeat(3, '<div class="sk sk-pill"></div>')}
            <div class="sk sk-pill wide" style="margin-left:auto"></div>
          </div>
          ${tableRows(6, 7)}
        </div>
      `;

    case 'price-list':
      return `
        <div class="sk-page">
          ${header}
          ${tableRows(5, 9)}
        </div>
      `;

    case 'control-panel':
      return `
        <div class="sk-page">
          <div class="sk-toolbar">
            ${repeat(3, '<div class="sk sk-pill"></div>')}
          </div>
          ${kpiRow}
          <div class="sk-card sk-stack">
            <div class="sk sk-line" style="width:120px"></div>
            <div class="sk sk-line sk-w-50"></div>
          </div>
          <div class="sk-two-col">
            <div class="sk-card sk-stack">
              ${repeat(4, '<div class="sk sk-line sk-w-75"></div>')}
            </div>
            <div class="sk-card sk-stack">
              ${repeat(4, '<div class="sk sk-line sk-w-75"></div>')}
            </div>
          </div>
        </div>
      `;

    default:
      return `
        <div class="sk-page">
          ${header}
          ${kpiRow}
          ${tableRows(5, 5)}
        </div>
      `;
  }
}


// The interface theme is a local preference; business data remains server-backed.
let savedTheme = 'light';
try { savedTheme = localStorage.getItem('carnix-theme') || 'light'; } catch {}
if (savedTheme === 'dark') document.documentElement.dataset.theme = 'dark';
else document.documentElement.dataset.theme = 'light';
const themeToggle = document.getElementById('theme-toggle');
function syncThemeControl() {
  const dark = document.documentElement.dataset.theme === 'dark';
  if (!themeToggle) return;
  themeToggle.textContent = dark ? '☀' : '◐';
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
const roleLabel = ({ admin: 'Admin', management: 'Management', tech: 'Technician', reception: 'Reception', dispatcher: 'Dispatcher' })[user.role] || user.role;

document.body.classList.toggle('is-admin', user.role === 'admin');
document.body.classList.toggle('is-management', user.role === 'management');
document.body.classList.toggle('can-manage-operations', ['admin', 'management'].includes(user.role));
document.body.classList.toggle('is-reception', user.role === 'reception');
document.body.classList.toggle('is-dispatch-operator', ['admin', 'management', 'reception', 'dispatcher'].includes(user.role));
document.body.dataset.role = user.role;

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
  '':           { title: 'Dashboard',  render: renderDashboard },
  'cases':      { title: 'Cases',      render: renderCases },
  'cases/new':  { title: 'New Case',   render: renderNewCase, caseEntryOnly: true },
  'production':  { title: 'Production', render: renderProductionBoard },
  'dispatch':    { title: 'Dispatch', render: renderDispatch, dispatchOnly: true },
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
    const activeRoute = key.startsWith('cases/') ? 'cases' : key;
    el.classList.toggle('active', routeAttr === activeRoute);
    if (routeAttr === activeRoute) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  mobileMoreToggle?.classList.toggle('active', ['dispatch', 'tickets', 'expenses', 'price-list', 'control-panel', 'data-tools', 'activity-log', 'pl'].includes(key));

  progressStart();
  main.innerHTML = skeletonFor(key);

  try {
    const html = await route.render(user);
    main.innerHTML = html;

    if (key === 'price-list') wirePriceList();
    if (key === 'cases')      wireCases();
    if (key === 'cases/new')  wireNewCase();
    if (key === 'production') wireProductionBoard();
    if (key === 'dispatch') wireDispatch();
    if (key === 'tickets') wireTickets();
    if (key === '')           wireDashboard();
     if (key === 'billing')    wireBilling();  
     if (key === 'expenses')   wireExpenses();
     if (key === 'pl')         wirePL();
     if (key === 'inventory')  wireInventory();
     if (key === 'control-panel') wireControlPanel();
     if (key === 'data-tools') wireDataTools();
     if (key === 'activity-log') wireActivityLog();
  } catch (err) {
    console.error('Page render error:', err);
    main.innerHTML = `<p style="color:var(--danger)">Error loading page: ${escapeHtml(err.message)}</p>`;
  } finally {
    progressDone();
  }
}

window.addEventListener('hashchange', navigate);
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
