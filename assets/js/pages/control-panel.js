import { supabase } from '../supabase.js?v=20261212-ui';
import { formatMoney } from '../formatting.js';
import { showAlert, showConfirm } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { invalidateSettings } from '../pdf-helpers.js?v=20261212-ui';
import { DEFAULT_DELIVERY_PREFERENCES, normalizeDeliveryPreferences } from '../delivery-scheduling.js?v=20261213-reception';
import { isDemoModeEnabled, setDemoModeEnabled } from '../demo-mode.js?v=20261217-demo-sandbox';

let settings = null;
let storageStats = null;
let dbStats = null;
let activityStats = null;
let users = [];
const ROLE_PERMISSIONS = {
  admin: ['Full system control', 'Users and Control Panel', 'Price List, Expenses, Reports, Invoices', 'All operational workflows'],
  management: ['Manage existing cases and doctor directory', 'Production assignments and Dispatch', 'Invoices and Billing', 'Inventory and issue tickets', 'No Price List, Expenses, Financial Reports, or user administration'],
  reception: ['Case intake and case lookup', 'Assign production work to technicians', 'Assign cases to delivery agents and complete dispatch handoff', 'Doctor contact details and pending-work context', 'Issue tickets; no finance or administration'],
  dispatcher: ['Dispatch and delivery route planning', 'Cases and doctor/clinic lookup', 'Issue tickets; no finance or user administration'],
  tech: ['Assigned production work', 'Issue stock to lab', 'No billing, dispatch, or administration'],
  delivery_agent: ['Assigned delivery routes and stop updates only'],
};
const ROLE_LABELS = { admin: 'Admin', management: 'Management', reception: 'Reception', dispatcher: 'Dispatcher', tech: 'Technician', delivery_agent: 'Delivery Agent' };
function renderRolePermissions(role) {
  return `<details class="cp-role-permissions"><summary>Permissions for this role</summary><ul>${(ROLE_PERMISSIONS[role] || []).map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul></details>`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}
const escapeAttr = escapeHtml;

function fmtBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + ' MB';
  return (n / (1024 * 1024 * 1024)).toFixed(3) + ' GB';
}
function inr(n) {
  return formatMoney(n);
}
function fmtDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

// ---------- Loaders ----------
async function loadAll() {
  const [s, st, db, act, us] = await Promise.all([
    supabase.from('settings').select('*').eq('id', 1).maybeSingle(),
    supabase.rpc('get_storage_stats'),
    supabase.rpc('get_database_stats'),
    supabase.rpc('get_activity_stats'),
    supabase.from('users').select('id, name, email, role, created_at').order('created_at', { ascending: true }),
  ]);

  if (s.error)   console.error('settings load error:', s.error);
  if (st.error)  console.error('storage stats error:', st.error);
  if (db.error)  console.error('database stats error:', db.error);
  if (act.error) console.error('activity stats error:', act.error);
  if (us.error)  console.error('users load error:', us.error);

  settings = s.data ?? {
    id: 1,
    bank:    { name: '', accountName: '', accountNumber: '', ifsc: '', branch: '' },
    upi:     { id: '', qrUrl: '' },
    contact: { phone: '', email: '', address: '' },
    invoice: { prefix: 'CARNIX', terms: '' },
    storage_quota_bytes: 1073741824,
    minimum_working_days: DEFAULT_DELIVERY_PREFERENCES.minimum_working_days,
  };
  settings.minimum_working_days = normalizeDeliveryPreferences(settings).minimum_working_days;

  storageStats  = st.data   ?? { totalBytes: 0, totalFiles: 0, buckets: [] };
  dbStats       = db.data   ?? { databaseBytes: 0, tables: [], connections: 0 };
  activityStats = act.data  ?? {};
  users         = us.data   ?? [];
}

function statCard(label, value, sub, tone = '') {
  return `
    <div class="kpi ${tone ? 'kpi-' + tone : ''}">
      <div class="kpi-head"><span class="kpi-label">${label}</span></div>
      <div class="kpi-value">${value}</div>
      ${sub ? `<div class="kpi-sub">${sub}</div>` : ''}
    </div>
  `;
}

// ---------- Render ----------
export async function renderControlPanel() {
  if (isDemoModeEnabled()) {
    return `<section class="demo-mode-control-panel"><span class="page-kicker">ISOLATED TEST SPACE</span><h1>Demo mode is active</h1><p>While demo mode is on, live CARNIX admin settings and account controls are hidden on this browser.</p><a class="btn-primary" href="#/demo">Return to Demo Workbench</a><label class="demo-mode-toggle"><input id="demo-mode-toggle" type="checkbox" checked><span><b>Enable test mode on this browser</b><small>Turn this off to return to live CARNIX pages.</small></span></label></section>`;
  }
  await loadAll();

  const s   = settings;
  const st  = storageStats;
  const db  = dbStats;
  const act = activityStats;

  const quota = Number(s.storage_quota_bytes) || 1073741824;
  const quotaUsagePct = quota > 0 ? (st.totalBytes / quota) * 100 : 0;

  const totalStorageStr = fmtBytes(st.totalBytes);
  const quotaStr        = fmtBytes(quota);
  const dbMB            = (db.databaseBytes / (1024 ** 2)).toFixed(1);

  return `
    <div class="cp-tabs" role="tablist" aria-label="Control Panel sections">
      <button class="cp-tab active" id="cp-tab-overview" role="tab" aria-selected="true" aria-controls="cp-pane-overview" tabindex="0" data-tab="overview">Overview</button>
      <button class="cp-tab" id="cp-tab-settings" role="tab" aria-selected="false" aria-controls="cp-pane-settings" tabindex="-1" data-tab="settings">Settings</button>
      <button class="cp-tab" id="cp-tab-users" role="tab" aria-selected="false" aria-controls="cp-pane-users" tabindex="-1" data-tab="users">Users</button>
      <button class="cp-tab" id="cp-tab-testing" role="tab" aria-selected="false" aria-controls="cp-pane-testing" tabindex="-1" data-tab="testing">Testing</button>
    </div>

    <!-- ============ OVERVIEW ============ -->
    <div class="cp-pane" id="cp-pane-overview" role="tabpanel" aria-labelledby="cp-tab-overview" tabindex="0" data-pane="overview">
      <div class="kpi-row">
        ${statCard(
          'Storage used',
          totalStorageStr,
          `${st.totalFiles} file${st.totalFiles === 1 ? '' : 's'} · of ${quotaStr}`,
          quotaUsagePct > 80 ? 'danger' : quotaUsagePct > 50 ? 'warning' : ''
        )}
        ${statCard('Database', dbMB + ' MB', `${db.connections} connections`, 'primary')}
        ${statCard('Total cases', act.cases ?? 0, `${act.delivered ?? 0} delivered`)}
        ${statCard('Doctors', act.doctors ?? 0, `${act.users ?? 0} users`)}
      </div>

      <div class="cp-section">
        <div class="dash-card-head">
          <div>
            <h4>Storage usage</h4>
            <span class="dash-card-sub">
              ${totalStorageStr} of ${quotaStr} · ${quotaUsagePct.toFixed(2)}% used
            </span>
          </div>
        </div>
        <div class="cp-quota-bar">
          <div class="cp-quota-fill ${quotaUsagePct > 80 ? 'danger' : quotaUsagePct > 50 ? 'warning' : ''}"
               style="width:${Math.min(quotaUsagePct, 100).toFixed(2)}%"></div>
        </div>
      </div>

      <div class="cp-grid">
        <div class="cp-section">
          <div class="dash-card-head">
            <div><h4>Storage by bucket</h4><span class="dash-card-sub">File count and size</span></div>
          </div>
          ${st.buckets.length ? `
            <div class="cp-list">
              ${st.buckets.map(b => `
                <div class="cp-list-row">
                  <div>
                    <b>${escapeHtml(b.bucket)}</b>
                    <span>${b.files} file${b.files === 1 ? '' : 's'}</span>
                  </div>
                  <b>${fmtBytes(b.bytes)}</b>
                </div>
              `).join('')}
            </div>
          ` : '<div class="empty-row">No files uploaded yet</div>'}
        </div>

        <div class="cp-section">
          <div class="dash-card-head">
            <div><h4>Database tables</h4><span class="dash-card-sub">Size and row count</span></div>
          </div>
          ${db.tables.length ? `
            <div class="cp-list">
              ${db.tables.map(t => `
                <div class="cp-list-row">
                  <div>
                    <b>${escapeHtml(t.name)}</b>
                    <span>${t.rows} row${t.rows === 1 ? '' : 's'}</span>
                  </div>
                  <b>${fmtBytes(t.bytes)}</b>
                </div>
              `).join('')}
            </div>
          ` : '<div class="empty-row">No tables yet</div>'}
        </div>
      </div>

      <div class="cp-section">
        <div class="dash-card-head">
          <div><h4>Business snapshot</h4><span class="dash-card-sub">All-time totals</span></div>
        </div>
        <div class="cp-snapshot">
          <div><span>Cases</span><b>${act.cases ?? 0}</b></div>
          <div><span>Delivered</span><b>${act.delivered ?? 0}</b></div>
          <div><span>Invoices</span><b>${act.invoices ?? 0}</b></div>
          <div><span>Expenses</span><b>${act.expenses ?? 0}</b></div>
          <div><span>Inventory items</span><b>${act.inventory ?? 0}</b></div>
          <div><span>Doctors</span><b>${act.doctors ?? 0}</b></div>
          <div><span>Income (paid)</span><b>${inr(act.income)}</b></div>
          <div><span>Expenses (paid)</span><b>${inr(act.expenseTotal)}</b></div>
        </div>
      </div>
    </div>

    <!-- ============ SETTINGS ============ -->
    <div class="cp-pane" id="cp-pane-settings" role="tabpanel" aria-labelledby="cp-tab-settings" tabindex="0" data-pane="settings" hidden>
      <form id="cp-settings-form">
        <div class="cp-section">
          <div class="dash-card-head"><div><h4>Bank details</h4><span class="dash-card-sub">Shown on invoice PDFs</span></div></div>
          <div class="form-grid">
            <label class="field"><span>Bank name</span>
              <input type="text" id="s-bank-name" value="${escapeAttr(s.bank?.name ?? '')}" /></label>
            <label class="field"><span>Account name</span>
              <input type="text" id="s-bank-acct-name" value="${escapeAttr(s.bank?.accountName ?? '')}" /></label>
            <label class="field"><span>Account number</span>
              <input type="text" id="s-bank-acct-no" value="${escapeAttr(s.bank?.accountNumber ?? '')}" /></label>
            <label class="field"><span>IFSC</span>
              <input type="text" id="s-bank-ifsc" value="${escapeAttr(s.bank?.ifsc ?? '')}" /></label>
            <label class="field field-wide"><span>Branch</span>
              <input type="text" id="s-bank-branch" value="${escapeAttr(s.bank?.branch ?? '')}" /></label>
          </div>
        </div>

        <div class="cp-section">
          <div class="dash-card-head"><div><h4>UPI</h4><span class="dash-card-sub">Shown on invoice PDFs</span></div></div>
          <div class="form-grid">
            <label class="field field-wide"><span>UPI ID</span>
              <input type="text" id="s-upi-id" value="${escapeAttr(s.upi?.id ?? '')}"
                     placeholder="yourlab@upi" /></label>
          </div>

          <div class="qr-uploader">
            <div class="qr-preview-wrap">
              <div class="qr-preview" id="qr-preview">
                ${s.upi?.qrUrl
                  ? `<img src="${escapeAttr(s.upi.qrUrl)}" alt="UPI QR" onerror="this.parentElement.innerHTML='<span>No QR</span>'" />`
                  : `<span>No QR</span>`}
              </div>
              <div class="qr-preview-info">
                <b>Payment QR code</b>
                <span id="qr-filename">${s.upi?.qrUrl ? escapeHtml(s.upi.qrUrl.split('/').pop()) : 'Nothing uploaded'}</span>
              </div>
            </div>
            <div class="qr-uploader-actions">
              <input type="file" accept="image/png,image/jpeg,image/webp" id="qr-file" style="display:none" />
              <button type="button" class="btn-ghost" id="qr-upload-btn">Upload QR</button>
              ${s.upi?.qrUrl && s.upi.qrUrl.includes('/storage/v1/object/public/branding/')
                ? `<button type="button" class="btn-ghost danger" id="qr-remove-btn">Remove</button>`
                : ''}
            </div>
          </div>
          <p class="auth-msg" id="qr-msg"></p>
        </div>

        <div class="cp-section">
          <div class="dash-card-head"><div><h4>Contact</h4><span class="dash-card-sub">Appears on invoices and receipts</span></div></div>
          <div class="form-grid">
            <label class="field"><span>Phone</span>
              <input type="text" id="s-phone" value="${escapeAttr(s.contact?.phone ?? '')}" /></label>
            <label class="field"><span>Email</span>
              <input type="text" id="s-email" value="${escapeAttr(s.contact?.email ?? '')}" /></label>
            <label class="field field-wide"><span>Address</span>
              <input type="text" id="s-address" value="${escapeAttr(s.contact?.address ?? '')}" /></label>
          </div>
        </div>

        <div class="cp-section">
          <div class="dash-card-head"><div><h4>Invoice</h4><span class="dash-card-sub">Preferences</span></div></div>
          <div class="form-grid">
            <label class="field"><span>Prefix</span>
              <input type="text" id="s-inv-prefix" value="${escapeAttr(s.invoice?.prefix ?? 'CARNIX')}" /></label>
            <label class="field field-wide"><span>Terms / footer note</span>
              <input type="text" id="s-inv-terms" value="${escapeAttr(s.invoice?.terms ?? '')}" /></label>
          </div>
        </div>

        <div class="cp-section">
          <div class="dash-card-head"><div><h4>Storage quota</h4><span class="dash-card-sub">Your Supabase plan limit</span></div></div>
          <div class="form-grid">
            <label class="field"><span>Quota (GB)</span>
              <input type="number" step="0.1" min="0" id="s-quota-gb"
                     value="${((Number(s.storage_quota_bytes) || 1073741824) / (1024 ** 3)).toFixed(2)}" /></label>
            <div class="field" style="justify-content:flex-end">
              <span>&nbsp;</span>
              <div style="font-size:.8rem;color:var(--text-muted);padding:14px 0">
                Free tier = 1 GB · Pro = 100 GB
              </div>
            </div>
          </div>
        </div>

        <div class="cp-section">
          <div class="dash-card-head"><div><h4>Delivery estimates</h4><span class="dash-card-sub">Reception suggestions use Monday to Friday working days.</span></div></div>
          <div class="form-grid">
            <label class="field"><span>Minimum working days</span>
              <input type="number" id="s-minimum-working-days" min="0" max="90" step="1" required value="${settings.minimum_working_days}" /></label>
            <label class="field"><span>Daily dispatch cap</span>
              <input type="number" id="s-daily-dispatch-capacity" min="1" max="5000" step="1" value="${s.daily_dispatch_capacity ?? ''}" placeholder="No cap yet" />
              <small>Leave blank until the lab has measured a sustainable daily output.</small></label>
          </div>
        </div>

        <div class="form-actions">
          <button type="submit" class="btn-primary" id="cp-save">Save settings</button>
        </div>
        <p class="auth-msg" id="cp-msg"></p>
      </form>
    </div>

    <!-- ============ USERS ============ -->
    <div class="cp-pane" id="cp-pane-users" role="tabpanel" aria-labelledby="cp-tab-users" tabindex="0" data-pane="users" hidden>
      <div class="cp-section">
        <div class="dash-card-head">
          <div><h4>Users</h4><span class="dash-card-sub">${users.length} account${users.length === 1 ? '' : 's'}</span></div>
        </div>
        <div class="table-wrap desktop-only">
          <table class="data-table">
            <thead>
              <tr><th>Name</th><th>Email</th><th>Role</th><th>Joined</th><th></th></tr>
            </thead>
            <tbody>
              ${users.map(u => `
                <tr data-id="${u.id}">
                  <td><b>${escapeHtml(u.name)}</b></td>
                  <td>${escapeHtml(u.email)}</td>
                  <td>
                    <select class="role-select" data-id="${u.id}">
                      <option value="tech" ${u.role === 'tech' ? 'selected' : ''}>Technician</option>
                      <option value="reception" ${u.role === 'reception' ? 'selected' : ''}>Reception</option>
                      <option value="dispatcher" ${u.role === 'dispatcher' ? 'selected' : ''}>Dispatcher</option>
                      <option value="delivery_agent" ${u.role === 'delivery_agent' ? 'selected' : ''}>Delivery Agent</option>
                      <option value="management" ${u.role === 'management' ? 'selected' : ''}>Management</option>
                      <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
                    </select>
                    <div data-role-permissions="${u.id}">${renderRolePermissions(u.role)}</div>
                  </td>
                  <td>${fmtDate(u.created_at)}</td>
                  <td class="row-actions">
                    <button class="btn-ghost cp-role-save" data-action="save-role" data-id="${u.id}" disabled aria-label="Save ${escapeAttr(u.name)} role">Save role</button>
                    <span class="cp-role-save-status" data-role-save-status="${u.id}" aria-live="polite">Role unchanged</span>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        <div class="mobile-only">
          ${users.map(u => `
            <div class="cp-user-row" data-id="${u.id}">
              <div class="cp-user-head">
                <b>${escapeHtml(u.name)}</b>
                <span class="badge badge-${u.role === 'admin' ? 'primary' : 'neutral'}">${({ admin: 'Admin', management: 'Management', tech: 'Technician', reception: 'Reception', dispatcher: 'Dispatcher', delivery_agent: 'Delivery Agent' })[u.role] || u.role}</span>
              </div>
              <div class="cp-user-email">${escapeHtml(u.email)}</div>
              <div class="cp-user-controls">
                <select class="role-select" data-id="${u.id}">
                  <option value="tech" ${u.role === 'tech' ? 'selected' : ''}>Technician</option>
                  <option value="reception" ${u.role === 'reception' ? 'selected' : ''}>Reception</option>
                  <option value="dispatcher" ${u.role === 'dispatcher' ? 'selected' : ''}>Dispatcher</option>
                  <option value="delivery_agent" ${u.role === 'delivery_agent' ? 'selected' : ''}>Delivery Agent</option>
                  <option value="management" ${u.role === 'management' ? 'selected' : ''}>Management</option>
                  <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
                </select>
                <button class="btn-ghost cp-role-save" data-action="save-role" data-id="${u.id}" disabled aria-label="Save ${escapeAttr(u.name)} role">Save role</button>
              </div>
              <div data-role-permissions="${u.id}">${renderRolePermissions(u.role)}</div>
              <p class="cp-role-save-status" data-role-save-status="${u.id}" aria-live="polite">Role unchanged</p>
            </div>
          `).join('')}
        </div>
      </div>
    </div>

    <!-- ============ TESTING ============ -->
    <div class="cp-pane" id="cp-pane-testing" role="tabpanel" aria-labelledby="cp-tab-testing" tabindex="0" data-pane="testing" hidden>
      <div class="cp-section demo-settings-panel">
        <div class="dash-card-head"><div><h4>Isolated demo mode</h4><span class="dash-card-sub">A local sandbox for trying the case workflow without touching real clinic data.</span></div><span class="demo-settings-badge">LOCAL ONLY</span></div>
        <div class="demo-settings-copy">
          <p>Demo cases and route progress are saved only in this browser. They do not create or update Supabase records, trays, delivery runs, or push notifications.</p>
          <ul><li>Six made-up cases start at different workflow stages.</li><li>Try intake, production, QC pass/fail, ready-for-dispatch, route assignment, pickups, and delivery completion.</li><li>Use <b>Reset demo cases</b> in the workbench to restore the sample scenario.</li></ul>
        </div>
        <label class="demo-mode-toggle"><input id="demo-mode-toggle" type="checkbox" ${isDemoModeEnabled() ? 'checked' : ''}><span><b>Enable test mode on this browser</b><small id="demo-mode-enabled-state">${isDemoModeEnabled() ? 'Enabled — opening the demo workbench.' : 'Off — normal CARNIX pages use live data.'}</small></span></label>
        <div class="form-actions"><a id="demo-open-workbench" class="btn-primary ${isDemoModeEnabled() ? '' : 'is-disabled'}" href="#/demo" ${isDemoModeEnabled() ? '' : 'aria-disabled="true"'}>Open Demo Workbench</a></div>
        <p class="demo-settings-warning"><b>Important:</b> Test mode is isolated and device-specific. It does not switch other users to demo mode.</p>
      </div>
    </div>
  `;
}

// ---------- Wire ----------
export function wireControlPanel() {
  // Tabs
  const tabs = [...document.querySelectorAll('.cp-tab[role="tab"]')];
  const activateTab = (tab, focus = false) => {
    const target = tab.dataset.tab;
    tabs.forEach(item => {
      const selected = item === tab;
      item.classList.toggle('active', selected);
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
    });
    document.querySelectorAll('.cp-pane[role="tabpanel"]').forEach(pane => {
      pane.hidden = pane.dataset.pane !== target;
    });
    if (focus) tab.focus();
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', event => {
      const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
      if (next < 0) return;
      event.preventDefault();
      activateTab(tabs[next], true);
    });
  });

  const demoToggle = document.getElementById('demo-mode-toggle');
  demoToggle?.addEventListener('change', () => {
    const enabled = demoToggle.checked;
    if (!setDemoModeEnabled(enabled)) {
      demoToggle.checked = !enabled;
      showAlert('Browser storage is unavailable, so test mode could not be changed.', { title: 'Cannot enable demo mode' });
      return;
    }
    const status = document.getElementById('demo-mode-enabled-state');
    const openLink = document.getElementById('demo-open-workbench');
    if (status) status.textContent = enabled ? 'Enabled — opening the demo workbench.' : 'Off — normal CARNIX pages use live data.';
    if (openLink) {
      openLink.classList.toggle('is-disabled', !enabled);
      openLink.setAttribute('aria-disabled', String(!enabled));
    }
    window.location.hash = enabled ? '#/demo' : '#/';
  });

  // Settings save
  const form = document.getElementById('cp-settings-form');
  const msg = document.getElementById('cp-msg');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const saveBtn = document.getElementById('cp-save');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    msg.textContent = ''; msg.className = 'auth-msg';

    const payload = {
      bank: {
        name: document.getElementById('s-bank-name').value.trim(),
        accountName: document.getElementById('s-bank-acct-name').value.trim(),
        accountNumber: document.getElementById('s-bank-acct-no').value.trim(),
        ifsc: document.getElementById('s-bank-ifsc').value.trim(),
        branch: document.getElementById('s-bank-branch').value.trim(),
      },
      upi: {
        id: document.getElementById('s-upi-id').value.trim(),
        qrUrl: settings.upi?.qrUrl ?? '',
      },
      contact: {
        phone: document.getElementById('s-phone').value.trim(),
        email: document.getElementById('s-email').value.trim(),
        address: document.getElementById('s-address').value.trim(),
      },
      invoice: {
        prefix: document.getElementById('s-inv-prefix').value.trim() || 'CARNIX',
        terms: document.getElementById('s-inv-terms').value.trim(),
      },
      storage_quota_bytes: Math.round(
        (Number(document.getElementById('s-quota-gb').value) || 1) * (1024 ** 3)
      ),
      minimum_working_days: Math.min(90, Math.max(0, Number.parseInt(document.getElementById('s-minimum-working-days').value, 10) || 0)),
      daily_dispatch_capacity: document.getElementById('s-daily-dispatch-capacity').value.trim()
        ? Math.min(5000, Math.max(1, Number.parseInt(document.getElementById('s-daily-dispatch-capacity').value, 10)))
        : null,
      updated_at: new Date().toISOString(),
    };

    const { error } = await supabase.from('settings').update(payload).eq('id', 1);

    saveBtn.disabled = false;
    saveBtn.textContent = 'Save settings';

    if (error) {
      msg.textContent = error.message;
      msg.className = 'auth-msg error';
      return;
    }
    invalidateSettings();
    msg.textContent = 'Settings saved. Delivery estimates and workspace settings are updated.';
    msg.className = 'auth-msg ok';
  });

  // Role permissions are presets. A changed selection is explicitly unsaved until saved.
  document.getElementById('cp-pane-users')?.addEventListener('change', event => {
    const select = event.target.closest('.role-select');
    if (!select) return;
    const id = select.dataset.id;
    const roleSelects = [...document.querySelectorAll(`.role-select[data-id="${id}"]`)];
    for (const matchingSelect of roleSelects) {
      matchingSelect.value = select.value;
      matchingSelect.dataset.savedRole = select.dataset.savedRole || matchingSelect.dataset.savedRole || matchingSelect.value;
    }
    const original = select.dataset.savedRole || select.value;
    const dirty = select.value !== original;
    for (const row of document.querySelectorAll(`[data-id="${id}"]`)) {
      const save = row.querySelector('[data-action="save-role"]');
      const status = row.querySelector('[data-role-save-status]');
      const summary = row.querySelector(`[data-role-permissions="${id}"]`);
      const roleLabel = row.querySelector('.cp-user-head .badge');
      if (save) { save.disabled = !dirty; save.classList.toggle('is-dirty', dirty); save.textContent = dirty ? 'Save role' : 'Save role'; }
      if (status) status.textContent = dirty ? 'Unsaved role change — save to apply these permissions' : 'Role unchanged';
      if (summary) summary.innerHTML = renderRolePermissions(select.value);
      if (roleLabel) roleLabel.textContent = ROLE_LABELS[select.value] || select.value;
    }
  });
  document.querySelectorAll('.role-select').forEach(select => { select.dataset.savedRole = select.value; });

  // User role changes
  document.getElementById('cp-pane-users')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action="save-role"]');
    if (!btn) return;
    const id = btn.dataset.id;
    const row = btn.closest('tr, .cp-user-row');
    const select = row?.querySelector('.role-select');
    if (!select) return;
    const newRole = select.value;
    btn.disabled = true;
    btn.classList.remove('is-dirty');
    btn.textContent = 'Saving…';
    const statuses = document.querySelectorAll(`[data-role-save-status="${id}"]`);
    statuses.forEach(status => { status.textContent = 'Saving role and permissions…'; });
    const { error } = await supabase.from('users').update({ role: newRole }).eq('id', id).select('id').single();
    if (error) {
      btn.disabled = false;
      btn.textContent = 'Save role';
      btn.classList.add('is-dirty');
      statuses.forEach(status => { status.textContent = `Could not save: ${error.message}`; });
      await showAlert(error.message, { title: 'Could not save user role' });
      return;
    }
    document.querySelectorAll(`.role-select[data-id="${id}"]`).forEach(roleSelect => {
      roleSelect.value = newRole;
      roleSelect.dataset.savedRole = newRole;
    });
    document.querySelectorAll(`[data-action="save-role"][data-id="${id}"]`).forEach(save => {
      save.disabled = true;
      save.classList.remove('is-dirty');
      save.textContent = 'Role saved';
    });
    statuses.forEach(status => { status.textContent = `Saved · ${ROLE_LABELS[newRole] || newRole} permissions are active`; });
    notify(`Role updated for ${row?.querySelector('b')?.textContent || 'user'}`);
  });

  // QR upload
  const qrFile = document.getElementById('qr-file');
  const qrUploadBtn = document.getElementById('qr-upload-btn');
  const qrRemoveBtn = document.getElementById('qr-remove-btn');
  const qrMsg = document.getElementById('qr-msg');

  qrUploadBtn?.addEventListener('click', () => qrFile?.click());

  qrFile?.addEventListener('change', async () => {
    const file = qrFile.files?.[0];
    if (!file) return;

    qrMsg.textContent = '';
    qrMsg.className = 'auth-msg';

    if (file.size > 5 * 1024 * 1024) {
      qrMsg.textContent = 'File too large. Max 5 MB.';
      qrMsg.className = 'auth-msg error';
      return;
    }

    qrUploadBtn.disabled = true;
    qrUploadBtn.textContent = 'Uploading…';

    const ext = (file.name.split('.').pop() || 'png').toLowerCase();
    const path = 'upi-qr.' + ext;

    const { error: upErr } = await supabase.storage
      .from('branding')
      .upload(path, file, { upsert: true, contentType: file.type });

    if (upErr) {
      qrMsg.textContent = upErr.message;
      qrMsg.className = 'auth-msg error';
      qrUploadBtn.disabled = false;
      qrUploadBtn.textContent = 'Upload QR';
      return;
    }

    const { data: { publicUrl } } = supabase.storage.from('branding').getPublicUrl(path);

    const { error: saveErr } = await supabase
      .from('settings')
      .update({
        upi: { ...settings.upi, qrUrl: publicUrl },
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);

    if (saveErr) {
      qrMsg.textContent = saveErr.message;
      qrMsg.className = 'auth-msg error';
      qrUploadBtn.disabled = false;
      qrUploadBtn.textContent = 'Upload QR';
      return;
    }

    settings.upi.qrUrl = publicUrl;
    invalidateSettings();
    document.getElementById('qr-preview').innerHTML = `<img src="${publicUrl}?v=${Date.now()}" alt="UPI QR" />`;
    document.getElementById('qr-filename').textContent = path;
    qrMsg.textContent = 'QR uploaded. New invoices will use it.';
    qrMsg.className = 'auth-msg ok';
    qrUploadBtn.disabled = false;
    qrUploadBtn.textContent = 'Upload QR';

    setTimeout(() => location.reload(), 900);
  });

  qrRemoveBtn?.addEventListener('click', async () => {
    if (!await showConfirm('Remove the QR code? Invoices will show a placeholder box.', { title: 'Remove QR code?', confirmLabel: 'Remove QR code', danger: true })) return;
    qrRemoveBtn.disabled = true;
    qrRemoveBtn.textContent = 'Removing…';

    const { data: files } = await supabase.storage.from('branding').list();
    const qrFiles = (files || []).filter(f => f.name.startsWith('upi-qr.'));
    if (qrFiles.length) {
      await supabase.storage.from('branding').remove(qrFiles.map(f => f.name));
    }

    await supabase.from('settings')
      .update({
        upi: { ...settings.upi, qrUrl: '' },
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);

    settings.upi.qrUrl = '';
    invalidateSettings();
    location.reload();
  });
}