import { supabase } from '../supabase.js?v=20261212-ui';
import { formatMoney } from '../formatting.js';
import { supportsCaseArchive } from '../db-capabilities.js?v=20261227-money';
import { loadOutstanding } from '../finance.js?v=20261227-money';

let chartInstance = null;
let chartThemeListenerAdded = false;
let dashboardCases = [];
let dashboardCalendarMonth = null;
let dashboardCalendarSelectedDate = null;
let dashboardInteractionsWired = false;
let dailyDispatchCapacity = null;

const STATUS_LABELS = {
  'in-queue': 'In Queue', received: 'Received', 'in-production': 'In Production',
  'quality-check': 'Quality Check', 'ready-for-dispatch': 'Ready for Dispatch',
  dispatched: 'Dispatched', delivered: 'Delivered', 'delivery-failed': 'Delivery Failed',
  returned: 'Returned', complete: 'Complete',
};

async function loadData() {
  const pageSize = 500;
  const concurrency = 4;
  // archived_at only exists once the latest database update is applied, so the
  // column list is built from a capability check instead of assuming it.
  const archiveReady = await supportsCaseArchive();
  const columns = [
    'id', 'received_date', 'doctor_name', 'patient_identifier', 'delivery_date',
    'delivered_at', 'status', 'notes', 'invoice_id',
    ...(archiveReady ? ['archived_at'] : []),
    'case_stages(case_type,label,quantity,unit_price,amount)',
  ].join(',');
  const queryPage = (from, to, includeCount = false) => supabase
    .from('cases')
    .select(columns, includeCount ? { count: 'exact' } : undefined)
    .order('received_date', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to);

  const { data: firstPage, count, error } = await queryPage(0, pageSize - 1, true);
  if (error) throw error;
  const allCases = [...(firstPage ?? [])];
  const total = count ?? allCases.length;
  const offsets = [];
  for (let from = pageSize; from < total; from += pageSize) offsets.push(from);

  // Keep pages bounded and concurrent: the dashboard still supports its all-time
  // drill-down, but avoids serial round trips and fetching columns it never uses.
  for (let index = 0; index < offsets.length; index += concurrency) {
    const pages = await Promise.all(offsets.slice(index, index + concurrency).map(from => queryPage(from, from + pageSize - 1)));
    for (const page of pages) {
      if (page.error) throw page.error;
      allCases.push(...(page.data ?? []));
    }
  }
  if (count == null && allCases.length === pageSize) {
    for (let from = pageSize; ; from += pageSize) {
      const { data, error: pageError } = await queryPage(from, from + pageSize - 1);
      if (pageError) throw pageError;
      allCases.push(...(data ?? []));
      if (!data || data.length < pageSize) break;
    }
  }
  const unique = [...new Map(allCases.map(item => [item.id, item])).values()];
  return unique.filter(c => !c.archived_at);
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

const caseTotal = c =>
  (c.case_stages ?? []).reduce((s, st) => s + Number(st.amount || 0), 0);

function daysFrom(dateStr) {
  if (!dateStr) return Infinity;
  const d = new Date(dateStr);
  const t = new Date(today());
  return Math.round((d - t) / 86400000);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

function fmtShort(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

const pad2 = value => String(value).padStart(2, '0');
const calendarDateKey = (year, monthIndex, day) => `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
const parseCalendarDate = value => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
};

function calendarDeliveriesByDate(cases, month) {
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const monthPrefix = `${year}-${pad2(monthIndex + 1)}-`;
  const deliveries = new Map();
  for (const item of cases) {
    if (!item.delivery_date || !item.delivery_date.startsWith(monthPrefix) || ['delivered', 'complete'].includes(item.status)) continue;
    if (!deliveries.has(item.delivery_date)) deliveries.set(item.delivery_date, []);
    deliveries.get(item.delivery_date).push(item);
  }
  for (const items of deliveries.values()) items.sort((a, b) => (a.doctor_name || '').localeCompare(b.doctor_name || ''));
  return deliveries;
}

function renderDeliveryCalendar() {
  if (!dashboardCalendarMonth) return '';
  const year = dashboardCalendarMonth.getFullYear();
  const monthIndex = dashboardCalendarMonth.getMonth();
  const monthName = dashboardCalendarMonth.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const firstWeekday = new Date(year, monthIndex, 1).getDay();
  const cells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const deliveries = calendarDeliveriesByDate(dashboardCases, dashboardCalendarMonth);
  const selectedDate = dashboardCalendarSelectedDate || today();
  const todayKey = today();
  const dayCells = Array.from({ length: cells }, (_, index) => {
    const day = index - firstWeekday + 1;
    if (day < 1 || day > daysInMonth) return '<span class="dash-calendar-blank" aria-hidden="true"></span>';
    const dateKey = calendarDateKey(year, monthIndex, day);
    const count = deliveries.get(dateKey)?.length || 0;
    const capacityCount = dashboardCases.filter(item => item.delivery_date === dateKey).length;
    const atCapacity = dailyDispatchCapacity != null && capacityCount >= dailyDispatchCapacity;
    const classes = ['dash-calendar-day', dateKey === selectedDate ? 'is-selected' : '', dateKey === todayKey ? 'is-today' : '', count ? 'has-deliveries' : '', atCapacity ? 'is-at-capacity' : ''].filter(Boolean).join(' ');
    const dateText = parseCalendarDate(dateKey).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    const accessibleLabel = `${dateText}${count ? `, ${count} delivery case${count === 1 ? '' : 's'}` : ', no deliveries'}${atCapacity ? ', daily dispatch cap reached' : ''}`;
    const visibleDots = Math.min(count, 4);
    const additionalCount = count - visibleDots;
    const markers = `${'<i></i>'.repeat(visibleDots)}${additionalCount ? `<b>+${additionalCount}</b>` : ''}`;
    return `<button class="${classes}" type="button" data-dashboard-calendar-date="${dateKey}" aria-pressed="${dateKey === selectedDate}" aria-label="${escapeHtml(accessibleLabel)}"><span class="dash-calendar-number">${day}</span><span class="dash-calendar-marker" aria-hidden="true">${markers}</span></button>`;
  }).join('');
  const selectedDateText = parseCalendarDate(selectedDate).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  const selectedCount = deliveries.get(selectedDate)?.length || 0;
  const selectedCapacityCount = dashboardCases.filter(item => item.delivery_date === selectedDate).length;
  const selectedFilter = `delivery:${selectedDate}`;
  return `<section class="dash-calendar-card" aria-label="Delivery calendar">
    <header class="dash-calendar-header"><h3>Delivery calendar</h3><div class="dash-calendar-nav"><button type="button" data-dashboard-calendar-month="-1" aria-label="Previous month">‹</button><h4 aria-live="polite">${escapeHtml(monthName)}</h4><button type="button" data-dashboard-calendar-month="1" aria-label="Next month">›</button></div></header>
    <div class="dash-calendar-weekdays" aria-hidden="true">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => `<span>${day}</span>`).join('')}</div>
    <div class="dash-calendar-grid" role="group" aria-label="${escapeHtml(monthName)} dates">${dayCells}</div>
    <footer class="dash-calendar-footer"><span>${escapeHtml(selectedDateText)} · ${selectedCount} active case${selectedCount === 1 ? '' : 's'}${dailyDispatchCapacity != null ? ` · ${selectedCapacityCount}/${dailyDispatchCapacity} slots booked${selectedCapacityCount >= dailyDispatchCapacity ? ' · cap reached' : ` · ${dailyDispatchCapacity - selectedCapacityCount} places left`}` : ''}</span><button type="button" data-dashboard-open="${selectedFilter}" aria-haspopup="dialog">View cases</button></footer>
  </section>`;
}
function paintDeliveryCalendar() {
  const root = document.getElementById('dash-delivery-calendar');
  if (root) root.innerHTML = renderDeliveryCalendar();
}

function shiftDashboardCalendar(offset) {
  if (!dashboardCalendarMonth) return;
  const currentDay = Number(dashboardCalendarSelectedDate?.slice(-2)) || 1;
  dashboardCalendarMonth = new Date(dashboardCalendarMonth.getFullYear(), dashboardCalendarMonth.getMonth() + offset, 1);
  const maxDay = new Date(dashboardCalendarMonth.getFullYear(), dashboardCalendarMonth.getMonth() + 1, 0).getDate();
  dashboardCalendarSelectedDate = calendarDateKey(dashboardCalendarMonth.getFullYear(), dashboardCalendarMonth.getMonth(), Math.min(currentDay, maxDay));
  paintDeliveryCalendar();
}

function dueLabel(c) {
  const d = daysFrom(c.delivery_date);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d > 1)   return `in ${d}d`;
  return `${Math.abs(d)}d late`;
}

function statCard(label, value, sub, filter, tone = '') {
  return `
    <button class="kpi dash-interactive ${tone ? 'kpi-' + tone : ''}" type="button"
      data-dashboard-open="${filter}" aria-haspopup="dialog" aria-label="Open ${escapeHtml(label)} details">
      <span class="kpi-head">
        <span class="kpi-label">${escapeHtml(label)}</span>
      </span>
      <span class="kpi-value">${value}</span>
      ${sub ? `<span class="kpi-sub">${escapeHtml(sub)}</span>` : ''}
    </button>
  `;
}

// Money opens the financial report instead of the case drill-down: invoices,
// not cases, are what is owed.
function moneyCard(label, value, sub, tone = '') {
  return `
    <a class="kpi dash-interactive ${tone ? 'kpi-' + tone : ''}" href="#/pl"
      aria-label="Open ${escapeHtml(label)} in Financial Reports">
      <span class="kpi-head">
        <span class="kpi-label">${escapeHtml(label)}</span>
      </span>
      <span class="kpi-value">${value}</span>
      ${sub ? `<span class="kpi-sub">${escapeHtml(sub)}</span>` : ''}
    </a>
  `;
}

function snapshotCard(label, value, filter, tone = '') {
  return `<button class="dash-snapshot-item dash-interactive ${tone ? `dash-snapshot-${tone}` : ''}" type="button" data-dashboard-open="${filter}" aria-haspopup="dialog">
    <span class="dash-snap-label">${escapeHtml(label)}</span><b>${value}</b>
  </button>`;
}

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// Build last 14 days of received counts for the chart
function buildDailyCounts(cases) {
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push({
      iso: localDateKey(d),
      label: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
      count: 0,
      revenue: 0,
    });
  }
  const index = Object.fromEntries(days.map((d, i) => [d.iso, i]));
  for (const c of cases) {
    const key = c.received_date;
    if (key in index) {
      days[index[key]].count += 1;
      days[index[key]].revenue += caseTotal(c);
    }
  }
  return days;
}

function dashboardFilterCases(filter) {
  const active = dashboardCases.filter(c => !['delivered', 'complete'].includes(c.status));
  if (filter === 'active') return active;
  if (filter === 'overdue') return active.filter(c => c.delivery_date && daysFrom(c.delivery_date) < 0)
    .sort((a, b) => new Date(a.delivery_date) - new Date(b.delivery_date));
  if (filter === 'due-soon') return active.filter(c => {
    const days = daysFrom(c.delivery_date);
    return days >= 0 && days <= 7;
  }).sort((a, b) => new Date(a.delivery_date) - new Date(b.delivery_date));
  if (filter === 'due-today') return active.filter(c => daysFrom(c.delivery_date) === 0);
  if (filter === 'due-tomorrow') return active.filter(c => daysFrom(c.delivery_date) === 1);
  if (filter === 'ready-for-dispatch') return dashboardCases.filter(c => c.status === 'ready-for-dispatch');
  if (filter === 'delivered-month') {
    const now = new Date();
    return dashboardCases.filter(c => {
      if (c.status !== 'delivered' || !c.delivered_at) return false;
      const date = new Date(c.delivered_at);
      return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
    });
  }
  if (filter === 'delivered-all') return dashboardCases.filter(c => c.status === 'delivered');
  if (filter === 'recent-14') {
    const start = new Date();
    start.setDate(start.getDate() - 13);
    const from = localDateKey(start);
    const to = localDateKey(new Date());
    return dashboardCases.filter(c => c.received_date >= from && c.received_date <= to);
  }
  if (filter === 'all') return dashboardCases;
  if (filter.startsWith('delivery:')) return dashboardCases.filter(c => c.delivery_date === filter.slice(9) && !['delivered', 'complete'].includes(c.status));
  if (filter.startsWith('status:')) return dashboardCases.filter(c => c.status === filter.slice(7));
  if (filter.startsWith('received:')) return dashboardCases.filter(c => c.received_date === filter.slice(9));
  return [];
}

function detailStatus(c) {
  if (!['delivered', 'complete'].includes(c.status) && c.delivery_date && daysFrom(c.delivery_date) < 0) return 'Overdue';
  return STATUS_LABELS[c.status] ?? 'Unknown';
}

function recentCasePresentation(c) {
  const overdue = !['delivered', 'complete'].includes(c.status) && c.delivery_date && daysFrom(c.delivery_date) < 0;
  const status = overdue ? 'Overdue' : (STATUS_LABELS[c.status] ?? 'Unknown');
  const filter = overdue ? 'overdue' : `status:${c.status}`;
  const cls = overdue || c.status === 'delivery-failed' ? 'danger'
    : ['delivered', 'complete', 'ready-for-dispatch'].includes(c.status) ? 'success'
      : c.status === 'quality-check' || c.status === 'returned' ? 'warning' : 'primary';
  return { overdue, status, filter, cls };
}

function dashboardCaseRow(c, filter) {
  const caseType = c.case_stages?.[0]?.case_type ?? 'Case';
  const due = c.delivery_date ? `Due ${fmtShort(c.delivery_date)}` : 'No due date';
  return `<button class="dash-detail-row" type="button" data-dashboard-case-id="${escapeHtml(c.id)}" data-dashboard-case-filter="${escapeHtml(filter)}">
    <span class="dash-detail-main"><b>${escapeHtml(c.doctor_name || 'Unnamed clinic')}</b><small>${escapeHtml(caseType)}${c.patient_identifier ? ` · ${escapeHtml(c.patient_identifier)}` : ''}</small></span>
    <span class="dash-detail-side"><span class="dash-detail-status">${escapeHtml(detailStatus(c))}</span><small>${due}</small></span>
    <span class="dash-detail-total">${formatMoney(caseTotal(c))}</span>
  </button>`;
}

function renderMobileRecentCase(c) {
  const { status, filter, cls } = recentCasePresentation(c);
  const type = c.case_stages?.[0]?.case_type ?? 'Case';
  const due = c.delivery_date ? `Due ${fmtShort(c.delivery_date)}` : 'No due date';
  return `<div class="dash-mobile-recent-row">
    <button class="dash-mobile-recent-open" type="button" data-dashboard-case-id="${escapeHtml(c.id)}" data-dashboard-case-filter="all" aria-label="Open ${escapeHtml(c.doctor_name)} · ${escapeHtml(type)} · ${due} · ${formatMoney(caseTotal(c))}">
      <b>${escapeHtml(c.doctor_name || 'Unnamed clinic')}</b><span>${escapeHtml(type)}</span>
    </button>
    <button class="badge badge-${cls} dash-status-trigger dash-mobile-recent-status" type="button" data-dashboard-status="${escapeHtml(filter)}" aria-haspopup="dialog">${escapeHtml(status)}</button>
  </div>`;
}

function renderDashboardCaseDetail(c) {
  const stages = c.case_stages ?? [];
  return `<div class="dash-detail-case">
    <button type="button" class="dash-detail-back" data-dashboard-back>Back to list</button>
    <div class="dash-detail-case-heading"><span class="dash-detail-status">${escapeHtml(detailStatus(c))}</span><h3>${escapeHtml(c.doctor_name || 'Unnamed clinic')}</h3><p>${escapeHtml(c.patient_identifier || 'Case')}</p></div>
    <dl class="dash-detail-facts"><div><dt>Received</dt><dd>${fmtShort(c.received_date)}</dd></div><div><dt>Expected delivery</dt><dd>${fmtShort(c.delivery_date)}</dd></div><div><dt>Billing</dt><dd>${c.invoice_id ? 'Invoiced' : 'Not invoiced yet'}</dd></div></dl>
    <section class="dash-detail-stages"><h4>Billable stages</h4>${stages.length ? stages.map(stage => `<div class="dash-detail-stage"><span>${escapeHtml(stage.case_type)}${stage.label ? ` · ${escapeHtml(stage.label)}` : ''}<small>${Number(stage.quantity)} × ${formatMoney(stage.unit_price)}</small></span><b>${formatMoney(stage.amount)}</b></div>`).join('') : '<p>No billable stages.</p>'}<div class="dash-detail-stage-total"><span>Case total</span><b>${formatMoney(caseTotal(c))}</b></div></section>
    ${c.notes ? `<section class="dash-detail-notes"><h4>Case notes</h4><p>${escapeHtml(c.notes)}</p></section>` : ''}
    <a class="btn-primary dash-detail-open-case" href="#/cases">Open cases</a>
  </div>`;
}

let activeDashboardPanel = { title: 'All cases', filter: 'all' };
let dashboardHashListenerAdded = false;
let dashboardPanelOpener = null;

function openDashboardPanel(title, filter, selectedCaseId = null) {
  activeDashboardPanel = { title, filter };
  const root = document.getElementById('dash-detail-root');
  const content = document.getElementById('dash-detail-content');
  const heading = document.getElementById('dash-detail-title');
  const subtitle = document.getElementById('dash-detail-subtitle');
  if (!root || !content || !heading || !subtitle) return;
  const cases = dashboardFilterCases(filter);
  const selectedCase = selectedCaseId ? dashboardCases.find(c => c.id === selectedCaseId) : null;
  if (root.hidden) dashboardPanelOpener = document.activeElement;
  heading.textContent = title;
  subtitle.textContent = selectedCase
    ? `${selectedCase.doctor_name || 'Case'} · ${detailStatus(selectedCase)}`
    : `${cases.length} case${cases.length === 1 ? '' : 's'}`;
  content.innerHTML = selectedCase
    ? renderDashboardCaseDetail(selectedCase)
    : cases.length
      ? `<div class="dash-detail-list">${cases.map(c => dashboardCaseRow(c, filter)).join('')}</div>`
      : '<div class="dash-detail-empty"><b>Nothing to show</b><p>There are no cases in this group right now.</p></div>';
  root.hidden = false;
  document.body.classList.add('dash-panel-open');
  root.querySelector('[data-dashboard-close]')?.focus();
}

function closeDashboardPanel() {
  const root = document.getElementById('dash-detail-root');
  if (root && !root.hidden) root.hidden = true;
  document.body.classList.remove('dash-panel-open');
  if (dashboardPanelOpener?.isConnected) dashboardPanelOpener.focus();
  dashboardPanelOpener = null;
}

function dashboardFilterTitle(filter) {
  const titles = {
    active: 'Active cases', overdue: 'Overdue cases', 'due-soon': 'Due in the next 7 days',
    'due-today': 'Due today', 'due-tomorrow': 'Due tomorrow', 'ready-for-dispatch': 'Ready for dispatch',
    'delivered-month': 'Delivered this month', 'delivered-all': 'All delivered cases', 'recent-14': 'Cases received in the last 14 days', all: 'All cases',
  };
  if (titles[filter]) return titles[filter];
  if (filter.startsWith('status:')) return `${STATUS_LABELS[filter.slice(7)] ?? 'Unknown'} cases`;
  if (filter.startsWith('received:')) return `Cases received ${fmtShort(filter.slice(9))}`;
  if (filter.startsWith('delivery:')) return `Deliveries for ${fmtShort(filter.slice(9))}`;
  return 'Cases';
}

export async function renderDashboard(user) {
  // Money is only visible to management, and it comes from the invoice ledger.
  const management = document.body.classList.contains('can-manage-operations');
  const [cases, settingsResult, money] = await Promise.all([
    loadData(),
    supabase.from('settings').select('daily_dispatch_capacity').eq('id', 1).maybeSingle(),
    management ? loadOutstanding().catch(() => ({ outstanding: 0, outstandingCount: 0 })) : Promise.resolve({ outstanding: 0, outstandingCount: 0 }),
  ]);
  const outstanding = { amount: money.outstanding, count: money.outstandingCount };
  dashboardCases = cases;
  dailyDispatchCapacity = settingsResult.data?.daily_dispatch_capacity != null && Number.isInteger(Number(settingsResult.data.daily_dispatch_capacity))
    ? Number(settingsResult.data.daily_dispatch_capacity) : null;

  const active = cases.filter(c => !['delivered', 'complete'].includes(c.status));
  const overdue = active
    .filter(c => c.delivery_date && daysFrom(c.delivery_date) < 0)
    .sort((a, b) => new Date(a.delivery_date) - new Date(b.delivery_date));
  const dueSoon = active
    .filter(c => {
      const d = daysFrom(c.delivery_date);
      return d >= 0 && d <= 7;
    })
    .sort((a, b) => new Date(a.delivery_date) - new Date(b.delivery_date));

  const deliveredThisMonth = cases.filter(c => {
    if (c.status !== 'delivered' || !c.delivered_at) return false;
    const d = new Date(c.delivered_at);
    const now = new Date();
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  }).length;
  const awaitingQC = cases.filter(c => c.status === 'quality-check').length;
  const readyForDispatch = cases.filter(c => c.status === 'ready-for-dispatch').length;

  const daily = buildDailyCounts(cases);
  const recent = cases.slice(0, 6);
  const currentDate = today();
  const [calendarYear, calendarMonth] = currentDate.split('-').map(Number);
  dashboardCalendarMonth = new Date(calendarYear, calendarMonth - 1, 1);
  const deliveryDates = [...calendarDeliveriesByDate(cases, dashboardCalendarMonth).keys()].sort();
  dashboardCalendarSelectedDate = deliveryDates.find(date => date >= currentDate) || deliveryDates[0] || currentDate;
  return `
    <div class="dash-header">
      <div class="dash-welcome"><h2>Dashboard</h2></div>
      <div class="dash-hero-tools"><a class="btn-primary" href="#/cases/new">New case</a></div>
    </div>

    <div class="kpi-row">
      ${statCard('Active cases', active.length, `${dueSoon.length} due this week`, 'active')}
      ${statCard('Overdue', overdue.length, overdue.length ? 'Needs attention' : 'All on track', 'overdue', overdue.length ? 'danger' : '')}
      ${management
        ? moneyCard('Outstanding', formatMoney(outstanding.amount), `${outstanding.count} invoice${outstanding.count === 1 ? '' : 's'} owed`, outstanding.amount > 0 ? 'warning' : '')
        : statCard('Ready for dispatch', readyForDispatch, 'Waiting for a route', 'ready-for-dispatch')}
      ${statCard('Delivered', deliveredThisMonth, 'This month', 'delivered-month', 'success')}
    </div>

    <div class="dash-two-col attention-grid">
      <div class="dash-section">
        <div class="dash-card-head">
          <button class="dash-section-trigger" type="button" data-dashboard-open="due-soon" aria-haspopup="dialog">
            <span><strong>Coming up · next 7 days</strong><span class="dash-card-sub">${dueSoon.length} case${dueSoon.length === 1 ? '' : 's'}</span></span>
          </button>
        </div>
        <div class="dash-list">
          ${dueSoon.length ? dueSoon.slice(0, 6).map(c => `
            <button class="dash-row" type="button" data-dashboard-case-id="${escapeHtml(c.id)}" data-dashboard-case-filter="due-soon">
              <span class="dash-row-left"><b>${escapeHtml(c.doctor_name)}</b><span>${escapeHtml(c.case_stages?.[0]?.case_type ?? '—')}${c.patient_identifier ? ` · ${escapeHtml(c.patient_identifier)}` : ''}</span></span>
              <span class="dash-row-right"><span class="dash-date">${fmtShort(c.delivery_date)}</span><span class="dash-pill primary">${dueLabel(c)}</span></span>
            </button>
          `).join('') : '<div class="dash-empty">Nothing due this week</div>'}
        </div>
      </div>

      <div class="dash-section">
        <div class="dash-card-head">
          <button class="dash-section-trigger" type="button" data-dashboard-open="overdue" aria-haspopup="dialog">
            <span><strong>Past due</strong><span class="dash-card-sub">${overdue.length} case${overdue.length === 1 ? '' : 's'}</span></span>
          </button>
        </div>
        <div class="dash-list">
          ${overdue.length ? overdue.slice(0, 6).map(c => `
            <button class="dash-row" type="button" data-dashboard-case-id="${escapeHtml(c.id)}" data-dashboard-case-filter="overdue">
              <span class="dash-row-left"><b>${escapeHtml(c.doctor_name)}</b><span>${escapeHtml(c.case_stages?.[0]?.case_type ?? '—')}${c.patient_identifier ? ` · ${escapeHtml(c.patient_identifier)}` : ''}</span></span>
              <span class="dash-row-right"><span class="dash-date overdue">${fmtShort(c.delivery_date)}</span><span class="dash-pill danger">${dueLabel(c)}</span></span>
            </button>
          `).join('') : '<div class="dash-empty">No overdue cases</div>'}
        </div>
      </div>
    </div>

    <div id="dash-delivery-calendar">${renderDeliveryCalendar()}</div>

    <div class="dash-main">
      <div class="dash-chart-card">
        <div class="dash-card-head">
          <button class="dash-section-trigger" type="button" data-dashboard-open="recent-14" aria-haspopup="dialog">
            <span><strong>Case volume</strong><span class="dash-card-sub">Last 14 days</span></span>
          </button>
        </div>
        <div class="chart-wrap">
          <canvas id="volume-chart" role="img" aria-label="Interactive case volume chart for the last 14 days. Select a bar to see cases received that day."></canvas>
        </div>
      </div>

      <div class="dash-snapshot">
        ${snapshotCard('Due today', active.filter(c => daysFrom(c.delivery_date) === 0).length, 'due-today')}
        ${snapshotCard('Due tomorrow', active.filter(c => daysFrom(c.delivery_date) === 1).length, 'due-tomorrow')}
        ${snapshotCard('Awaiting QC', awaitingQC, 'status:quality-check', awaitingQC ? 'warning' : '')}
        ${snapshotCard('Ready to dispatch', readyForDispatch, 'status:ready-for-dispatch', readyForDispatch ? 'success' : '')}
      </div>
    </div>

    <div class="dash-section">
      <div class="dash-card-head">
        <div>
          <h4>Recent cases</h4>
        </div>
        <button type="button" class="dash-link dash-link-button" data-dashboard-open="all" aria-haspopup="dialog">View all</button>
      </div>
      ${recent.length ? `
        <div class="table-wrap dash-recent-desktop desktop-only">
          <table class="data-table dash-table">
            <thead>
              <tr>
                <th>Received</th>
                <th>Doctor</th>
                <th>Case</th>
                <th>Delivery</th>
                <th>Total</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${recent.map(c => {
                const { overdue, status, filter, cls } = recentCasePresentation(c);
                return `
                 <tr data-dashboard-case-row="${escapeHtml(c.id)}">
  <td class="dash-cell-received" data-label="Received">${fmtShort(c.received_date)}</td>
  <td class="dash-cell-doctor" data-label="Doctor"><button class="dash-case-table-trigger" type="button" data-dashboard-case-id="${escapeHtml(c.id)}" data-dashboard-case-filter="all">${escapeHtml(c.doctor_name)}</button></td>
  <td class="dash-cell-case" data-label="Case">${escapeHtml(c.case_stages?.[0]?.case_type ?? '—')}</td>
  <td class="dash-cell-delivery ${overdue ? 'cell-overdue' : ''}" data-label="Delivery">${fmtShort(c.delivery_date)}</td>
  <td class="dash-cell-total" data-label="Total">${formatMoney(caseTotal(c))}</td>
  <td class="dash-cell-status" data-label="Status"><button class="badge badge-${cls} dash-status-trigger" type="button" data-dashboard-status="${escapeHtml(filter)}" aria-haspopup="dialog">${escapeHtml(status)}</button></td>
</tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
        <div class="dash-recent-mobile mobile-only" aria-label="Recent cases">
          ${recent.map(renderMobileRecentCase).join('')}
        </div>
      ` : '<div class="dash-empty">No cases yet. Create one to see it here.</div>'}
    </div>

    <div class="dash-panel-root" id="dash-detail-root" hidden>
      <button class="dash-panel-backdrop" type="button" data-dashboard-close aria-label="Close dashboard details"></button>
      <section class="dash-panel" role="dialog" aria-modal="true" aria-labelledby="dash-detail-title" aria-describedby="dash-detail-subtitle" tabindex="-1">
        <header class="dash-panel-header"><div><h2 id="dash-detail-title">Cases</h2><p id="dash-detail-subtitle"></p></div><button type="button" class="dash-panel-close" data-dashboard-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#close"/></svg></button></header>
        <div class="dash-panel-content" id="dash-detail-content"></div>
      </section>
    </div>
  `;
}

function updateDashboardChartTheme() {
  if (!chartInstance) return;
  const styles = getComputedStyle(document.documentElement);
  const primary = styles.getPropertyValue('--primary').trim();
  const muted = styles.getPropertyValue('--text-muted').trim();
  const border = styles.getPropertyValue('--border').trim();
  chartInstance.data.datasets[0].backgroundColor = primary;
  chartInstance.options.scales.x.ticks.color = muted;
  chartInstance.options.scales.y.ticks.color = muted;
  chartInstance.options.scales.y.grid.color = border;
  chartInstance.update('none');
}

export function wireDashboard() {
  if (!dashboardHashListenerAdded) {
    window.addEventListener('hashchange', closeDashboardPanel);
    dashboardHashListenerAdded = true;
  }
  if (!chartThemeListenerAdded) {
    window.addEventListener('carnix:theme-change', updateDashboardChartTheme);
    chartThemeListenerAdded = true;
  }
  const app = document.getElementById('app');
  if (app && !dashboardInteractionsWired) {
    app.addEventListener('click', event => {
      const monthButton = event.target.closest('[data-dashboard-calendar-month]');
      if (monthButton) {
        const offset = Number(monthButton.dataset.dashboardCalendarMonth);
        shiftDashboardCalendar(offset);
        app.querySelector(`[data-dashboard-calendar-month="${offset}"]`)?.focus();
        return;
      }
      const calendarDay = event.target.closest('[data-dashboard-calendar-date]');
      if (calendarDay) {
        dashboardCalendarSelectedDate = calendarDay.dataset.dashboardCalendarDate;
        paintDeliveryCalendar();
        app.querySelector(`[data-dashboard-calendar-date="${dashboardCalendarSelectedDate}"]`)?.focus();
        const filter = `delivery:${dashboardCalendarSelectedDate}`;
        openDashboardPanel(dashboardFilterTitle(filter), filter);
        return;
      }
      const close = event.target.closest('[data-dashboard-close]');
      if (close) { closeDashboardPanel(); return; }
      const back = event.target.closest('[data-dashboard-back]');
      if (back) { openDashboardPanel(activeDashboardPanel.title, activeDashboardPanel.filter); return; }
      const status = event.target.closest('[data-dashboard-status]');
      if (status) {
        const filter = status.dataset.dashboardStatus;
        openDashboardPanel(dashboardFilterTitle(filter), filter);
        return;
      }
      const opener = event.target.closest('[data-dashboard-open]');
      if (opener) {
        const filter = opener.dataset.dashboardOpen;
        openDashboardPanel(dashboardFilterTitle(filter), filter);
        return;
      }
      const caseButton = event.target.closest('[data-dashboard-case-id]');
      if (caseButton) {
        const filter = caseButton.dataset.dashboardCaseFilter || 'all';
        const title = filter === 'all' ? 'Recent cases' : dashboardFilterTitle(filter);
        openDashboardPanel(title, filter, caseButton.dataset.dashboardCaseId);
        return;
      }
      const tableRow = event.target.closest('[data-dashboard-case-row]');
      if (tableRow) openDashboardPanel('Recent cases', 'all', tableRow.dataset.dashboardCaseRow);
    });
    app.addEventListener('keydown', event => {
      const panel = document.getElementById('dash-detail-root');
      if (event.key === 'Escape') { closeDashboardPanel(); return; }
      if (event.key === 'Tab' && panel && !panel.hidden) {
        const focusable = [...panel.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),[tabindex]:not([tabindex="-1"])')];
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    });
    dashboardInteractionsWired = true;
  }
  const canvas = document.getElementById('volume-chart');
  if (!canvas || typeof Chart === 'undefined') return;

  // Destroy prior instance if any
  if (chartInstance) { chartInstance.destroy(); chartInstance = null; }

  const daily = buildDailyCounts(dashboardCases);
  const styles = getComputedStyle(document.documentElement);
  const primary = styles.getPropertyValue('--primary').trim() || '#1E3F73';
  const gridColor = styles.getPropertyValue('--border').trim() || '#e2e6e8';
  const textColor = styles.getPropertyValue('--text-muted').trim() || '#6B7280';

  chartInstance = new Chart(canvas, {
        type: 'bar',
        data: {
          labels: daily.map(d => d.label),
          datasets: [{
            label: 'Cases',
            data: daily.map(d => d.count),
            backgroundColor: primary,
            borderRadius: 6,
            barThickness: 14,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          onClick: (_event, elements) => {
            if (!elements.length) return;
            const point = daily[elements[0].index];
            const filter = `received:${point.iso}`;
            openDashboardPanel(dashboardFilterTitle(filter), filter);
          },
          onHover: (event, elements) => {
            if (event?.native?.target) event.native.target.style.cursor = elements.length ? 'pointer' : 'default';
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              displayColors: false,
              callbacks: {
                title: (items) => items[0].label,
                label: (item) => `${item.parsed.y} case${item.parsed.y === 1 ? '' : 's'}`,
              },
            },
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: textColor, font: { size: 10 } },
            },
            y: {
              beginAtZero: true,
              ticks: {
                color: textColor,
                font: { size: 10 },
                precision: 0,
                stepSize: 1,
              },
              grid: { color: gridColor, drawBorder: false },
            },
          },
        },
  });
}
