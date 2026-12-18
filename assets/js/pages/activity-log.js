import { supabase } from '../supabase.js?v=20261212-ui';
import { pageWindow, renderPagination } from '../list-pagination.js?v=20261212-list-1';
import { notify } from '../ui-feedback.js?v=20261220-onyx-dismiss';

const PAGE_SIZE = 30;
const FETCH_LIMIT = 500;
let logRows = [];
let loadError = '';
let logPage = 1;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function formatTimestamp(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true,
  });
}

function tableLabel(name) {
  return String(name || '').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

function recordLabel(row) {
  const source = row.new_data?.redacted ? row.old_data : row.new_data || row.old_data || {};
  const descriptive = source?.doctor_name || source?.vendor || source?.name || source?.invoice_number || source?.event_type || source?.task_type;
  return descriptive ? String(descriptive) : `${tableLabel(row.table_name)} · ${String(row.record_id || '').slice(0, 8)}`;
}

function displayValue(value) {
  if (value === undefined) return '—';
  if (value === null) return 'null';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function renderDiff(row) {
  if (row.old_data?.redacted || row.new_data?.redacted) {
    return '<p class="activity-redacted">Sensitive values are redacted; changed field names are shown.</p>';
  }
  const fields = row.changed_fields || [];
  if (!fields.length) return '<span class="field-hint">No field-level differences recorded.</span>';
  return `<details class="activity-diff"><summary>View ${fields.length} changed field${fields.length === 1 ? '' : 's'}</summary><ul>${fields.map(field => {
    const before = displayValue(row.old_data?.[field]);
    const after = displayValue(row.new_data?.[field]);
    return `<li><b>${escapeHtml(tableLabel(field))}</b><span><code>${escapeHtml(before)}</code><span class="activity-arrow" aria-hidden="true"> → </span><code>${escapeHtml(after)}</code></span></li>`;
  }).join('')}</ul></details>`;
}

function renderRows(rows) {
  if (!rows.length) return '<tr><td class="empty-row" colspan="5">No activity matches these filters.</td></tr>';
  return rows.map(row => `
    <tr>
      <td data-label="When" class="activity-time">${escapeHtml(formatTimestamp(row.occurred_at))}</td>
      <td data-label="Who"><div class="cell-main">${escapeHtml(row.actor_name || 'System / unknown')}</div>${row.actor_id ? `<div class="cell-sub" title="${escapeHtml(row.actor_id)}">${escapeHtml(String(row.actor_id).slice(0, 8))}</div>` : ''}</td>
      <td data-label="Action"><span class="badge ${row.operation === 'DELETE' ? 'badge-danger' : row.operation === 'INSERT' ? 'badge-success' : 'badge-neutral'}">${escapeHtml(row.operation)}</span><div class="cell-sub">${escapeHtml(tableLabel(row.table_name))}</div></td>
      <td data-label="Entry"><div class="cell-main">${escapeHtml(recordLabel(row))}</div><div class="cell-sub" title="${escapeHtml(row.record_id)}">ID ${escapeHtml(String(row.record_id || '').slice(0, 8))}</div></td>
      <td data-label="Changes">${renderDiff(row)}</td>
    </tr>`).join('');
}

function renderRowsMobile(rows) {
  if (!rows.length) return '<div class="empty-row">No activity matches these filters.</div>';
  return rows.map(row => `
    <article class="activity-card">
      <div class="activity-card-head"><span class="badge ${row.operation === 'DELETE' ? 'badge-danger' : row.operation === 'INSERT' ? 'badge-success' : 'badge-neutral'}">${escapeHtml(row.operation)}</span><time>${escapeHtml(formatTimestamp(row.occurred_at))}</time></div>
      <div class="cell-main">${escapeHtml(recordLabel(row))}</div>
      <div class="activity-card-meta">${escapeHtml(tableLabel(row.table_name))} · ${escapeHtml(row.actor_name || 'System / unknown')}</div>
      ${renderDiff(row)}
    </article>`).join('');
}

async function loadActivityRows() {
  const result = await supabase.from('activity_audit_log')
    .select('id, occurred_at, actor_id, actor_name, table_name, record_id, operation, changed_fields, old_data, new_data')
    .order('occurred_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(FETCH_LIMIT);
  loadError = result.error?.message || '';
  logRows = result.data || [];
}

export async function renderActivityLog() {
  await loadActivityRows();
  logPage = 1;
  const tables = [...new Set(logRows.map(row => row.table_name))].sort();
  const fromDate = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  return `
    <div class="ops-page-heading"><div><span class="page-kicker">ADMINISTRATION / HISTORY</span><h1>Activity log</h1><p>Recent record changes with timestamp, actor, and field-level details.</p></div><button class="btn-ghost" id="activity-log-refresh" type="button">Refresh</button></div>
    ${loadError ? `<div class="auth-msg error activity-error">Activity log is unavailable. The database migration may not be deployed, or your account may not have admin access. <span>${escapeHtml(loadError)}</span></div>` : ''}
    <div class="activity-note">Shows the latest ${FETCH_LIMIT} events. History begins when the audit migration is deployed; older activity is not backfilled. Sensitive settings values are redacted.</div>
    <div class="filter-row activity-filters">
      <input type="search" id="activity-search" class="search-input" placeholder="Search actor, table, entry, or field…" />
      <select id="activity-table" class="search-input"><option value="all">All record types</option>${tables.map(table => `<option value="${escapeHtml(table)}">${escapeHtml(tableLabel(table))}</option>`).join('')}</select>
      <select id="activity-operation" class="search-input"><option value="all">All actions</option><option value="INSERT">Created</option><option value="UPDATE">Updated</option><option value="DELETE">Deleted</option></select>
      <label class="activity-date-filter"><span>From</span><input type="date" id="activity-from" value="${fromDate}" /></label>
      <label class="activity-date-filter"><span>To</span><input type="date" id="activity-to" value="${new Date().toISOString().slice(0, 10)}" /></label>
    </div>
    <div class="table-wrap neu-card desktop-only activity-table-wrap"><table class="data-table activity-table"><thead><tr><th>Timestamp</th><th>User</th><th>Action / area</th><th>Entry</th><th>Changes</th></tr></thead><tbody id="activity-log-rows">${loadError ? '<tr><td colspan="5" class="empty-row">No audit events loaded.</td></tr>' : renderRows([])}</tbody></table></div>
    <div class="activity-cards mobile-only" id="activity-log-cards">${loadError ? '<div class="empty-row">No audit events loaded.</div>' : renderRowsMobile([])}</div>
    <div id="activity-log-pagination"></div>
  `;
}

export function wireActivityLog() {
  const root = document.getElementById('app');
  if (!root) return;
  const search = root.querySelector('#activity-search');
  const table = root.querySelector('#activity-table');
  const operation = root.querySelector('#activity-operation');
  const from = root.querySelector('#activity-from');
  const to = root.querySelector('#activity-to');
  const paint = () => {
    const query = (search.value || '').trim().toLowerCase();
    const selectedTable = table.value;
    const selectedOperation = operation.value;
    const start = from.value || '';
    const end = to.value || '';
    const filtered = logRows.filter(row => {
      const day = String(row.occurred_at || '').slice(0, 10);
      const haystack = [row.actor_name, row.actor_id, row.table_name, row.record_id, row.operation, recordLabel(row), ...(row.changed_fields || [])].join(' ').toLowerCase();
      return (!query || haystack.includes(query))
        && (selectedTable === 'all' || row.table_name === selectedTable)
        && (selectedOperation === 'all' || row.operation === selectedOperation)
        && (!start || day >= start)
        && (!end || day <= end);
    });
    const page = pageWindow(filtered, logPage, PAGE_SIZE);
    logPage = page.page;
    root.querySelector('#activity-log-rows').innerHTML = renderRows(page.items);
    root.querySelector('#activity-log-cards').innerHTML = renderRowsMobile(page.items);
    root.querySelector('#activity-log-pagination').innerHTML = renderPagination(page, 'activity-log');
  };
  [search, table, operation, from, to].forEach(input => {
    input.addEventListener(input === search ? 'input' : 'change', () => { logPage = 1; paint(); });
  });
  root.querySelector('#activity-log-pagination')?.addEventListener('click', event => {
    const button = event.target.closest('button[data-list-page="activity-log"]');
    if (!button) return;
    logPage = Number(button.dataset.page);
    paint();
    root.querySelector('#activity-log-pagination [aria-current="page"]')?.focus();
  });
  root.querySelector('#activity-log-refresh')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    await loadActivityRows();
    const errorBanner = root.querySelector('.activity-error');
    if (loadError) {
      if (errorBanner) errorBanner.innerHTML = `Activity log is unavailable. The database migration may not be deployed, or your account may not have admin access. <span>${escapeHtml(loadError)}</span>`;
      notify('Could not refresh activity log', { type: 'error' });
    } else {
      errorBanner?.remove();
      notify('Activity log refreshed');
    }
    button.disabled = false;
    logPage = 1;
    paint();
  });
  paint();
}
