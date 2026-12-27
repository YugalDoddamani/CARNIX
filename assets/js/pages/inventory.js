import { supabase } from '../supabase.js?v=20261212-ui';
import { showConfirm } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { notify } from '../ui-feedback.js?v=20261220-onyx-dismiss';
import { pageWindow, renderPagination } from '../list-pagination.js?v=20261212-list-1';

let allItems = [];
let issuedByItem = new Map();
let recentIssues = [];
let inventoryPage = 1;
let activeFilter = 'all'; // all | low | out
let searchQuery = '';

const CATEGORIES = [
  'Dental Stone', 'Plaster', 'Wax', 'Wire', 'Teeth', 'Acrylic',
  'Consumables', 'Materials', 'Tools', 'Equipment', 'Other',
];

const UNITS = ['kg', 'g', 'box', 'pack', 'piece', 'roll', 'litre', 'set'];

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}
const escapeAttr = escapeHtml;

// ---------- Load ----------
async function loadData() {
  const { data, error } = await supabase
    .from('inventory')
    .select('*')
    .order('name', { ascending: true });
  if (error) throw error;
  allItems = data ?? [];
  const [{ data: issues, error: issuesError }, { data: recent, error: recentError }] = await Promise.all([
    supabase.from('inventory_lab_issues').select('inventory_id,quantity'),
    supabase.from('inventory_lab_issues').select('inventory_id,quantity,issued_by_name,created_at').order('created_at', { ascending: false }).limit(12),
  ]);
  if (issuesError) throw issuesError;
  if (recentError) throw recentError;
  issuedByItem = new Map();
  for (const issue of issues ?? []) issuedByItem.set(issue.inventory_id, (issuedByItem.get(issue.inventory_id) || 0) + Number(issue.quantity || 0));
  recentIssues = recent ?? [];
}

// ---------- Status ----------
function stockStatus(item) {
  const q = Number(item.quantity) || 0;
  const min = Number(item.min_quantity) || 0;
  if (q <= 0) return { key: 'out', label: 'Out of stock', cls: 'danger' };
  if (q <= min) return { key: 'low', label: 'Low stock', cls: 'warning' };
  return { key: 'ok', label: 'In stock', cls: 'success' };
}

function computeStats(list) {
  let low = 0, out = 0;
  for (const i of list) {
    const s = stockStatus(i);
    if (s.key === 'out') out++;
    else if (s.key === 'low') low++;
  }
  return { total: list.length, low, out };
}

function filterItems() {
  let list = allItems;
  if (activeFilter === 'low') list = list.filter(i => stockStatus(i).key === 'low');
  if (activeFilter === 'out') list = list.filter(i => stockStatus(i).key === 'out');
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    list = list.filter(i =>
      (i.name ?? '').toLowerCase().includes(q) ||
      (i.category ?? '').toLowerCase().includes(q) ||
      (i.vendor ?? '').toLowerCase().includes(q)
    );
  }
  return list;
}

function statCard(label, value, tone = '') {
  return `<div class="stat-card ${tone ? 'tone-' + tone : ''}">
    <span class="stat-label">${label}</span>
    <span class="stat-value">${value}</span>
  </div>`;
}

// ---------- Rows ----------
function renderRows(list) {
  const canManage = ['admin', 'management'].includes(document.body.dataset.role);
  if (!list.length) {
    return `<tr><td colspan="7" class="empty-row">No items to show</td></tr>`;
  }
  return list.map(it => {
    const st = stockStatus(it);
    const qty = Number(it.quantity) || 0;
    const min = Number(it.min_quantity) || 0;
    return `<tr data-id="${it.id}" class="inv-row">
      <td data-label="Item">
        <div class="cell-main">${escapeHtml(it.name)}</div>
        ${it.vendor ? `<div class="cell-sub">${escapeHtml(it.vendor)}</div>` : ''}
      </td>
      <td data-label="Category">
        ${it.category ? `<span class="badge badge-neutral">${escapeHtml(it.category)}</span>` : '—'}
      </td>
      <td data-label="Available">
        <div class="stock-cell">
          ${canManage ? `<button class="stock-btn" data-action="dec" data-id="${it.id}" aria-label="Decrease">−</button>` : ''}
          <b class="stock-value ${st.key !== 'ok' ? 'stock-' + st.key : ''}">${qty}</b>
          <span class="stock-unit">${escapeHtml(it.unit || '')}</span>
          ${canManage ? `<button class="stock-btn" data-action="inc" data-id="${it.id}" aria-label="Increase">+</button>` : ''}
        </div>
      </td>
      <td data-label="Issued to lab">${Number(issuedByItem.get(it.id) || 0)} ${escapeHtml(it.unit || '')}</td>
      <td data-label="Min">${min} ${escapeHtml(it.unit || '')}</td>
      <td data-label="Status">
        <span class="badge badge-${st.cls}">${st.label}</span>
      </td>
      <td data-label="" class="row-actions">
        <button class="btn-ghost" data-action="issue" data-id="${it.id}" aria-label="Issue ${escapeAttr(it.name)} to lab" ${qty <= 0 ? 'disabled' : ''}>Issue to lab</button>
        ${canManage ? `<button class="kebab-btn" data-action="menu" data-id="${it.id}" aria-label="Actions">⋯</button>` : ''}
      </td>
    </tr>`;
  }).join('');
}

function renderMobileRows(list) {
  const canManage = ['admin', 'management'].includes(document.body.dataset.role);
  if (!list.length) return `<div class="empty-row">No items to show</div>`;
  return list.map(it => {
    const st = stockStatus(it);
    const qty = Number(it.quantity) || 0;
    return `
      <div class="mcase-row inv-row" data-id="${it.id}">
        <div class="mcase-head">
          <b class="mcase-doctor">${escapeHtml(it.name)}</b>
          <span class="badge badge-${st.cls}">${st.label}</span>
        </div>
        <div class="mcase-type">${escapeHtml(it.category || '—')}${it.vendor ? ' · ' + escapeHtml(it.vendor) : ''}</div>
        <div class="inv-mobile-stock">
          ${canManage ? `<button class="stock-btn" data-action="dec" data-id="${it.id}" aria-label="Decrease">−</button>` : ''}
          <span class="inv-qty">${qty} <span class="stock-unit">${escapeHtml(it.unit || '')}</span></span>
          ${canManage ? `<button class="stock-btn" data-action="inc" data-id="${it.id}" aria-label="Increase">+</button>` : ''}
        </div>
        <div class="stock-unit">Issued to lab: ${Number(issuedByItem.get(it.id) || 0)} ${escapeHtml(it.unit || '')}</div>
        <button class="btn-ghost" data-action="issue" data-id="${it.id}" ${qty <= 0 ? 'disabled' : ''}>Issue to lab</button>
      </div>
    `;
  }).join('');
}

// ---------- Render ----------
export async function renderInventory() {
  await loadData();
  const canManage = ['admin', 'management'].includes(document.body.dataset.role);
  const s = computeStats(allItems);
  const filtered = filterItems();
  const page = pageWindow(filtered, inventoryPage);
  inventoryPage = page.page;

  return `
    <div class="ops-page-heading">
      <div><span class="page-kicker">RESOURCES / MATERIALS</span><h1>Inventory</h1><p>Available store stock and quantity issued to the lab. Issues record who and when; consumption is not tracked.</p></div>
      ${canManage ? '<button class="btn-primary" id="new-item-btn"><span aria-hidden="true">＋</span> Add item</button>' : '<a class="btn-ghost" href="#/tickets">Raise an issue</a>'}
    </div>

    <div class="stats-row">
      ${statCard('Total items', s.total)}
      ${statCard('Low stock', s.low, s.low ? 'warning' : '')}
      ${statCard('Out of stock', s.out, s.out ? 'danger' : '')}
      ${statCard('Categories', new Set(allItems.map(i => i.category).filter(Boolean)).size)}
    </div>

    <details class="neu-card" style="padding:12px 16px;margin:14px 0"><summary>Recent lab issues <span class="stock-unit">(name, quantity and time recorded automatically)</span></summary>${recentIssues.length ? `<div style="overflow:auto;margin-top:10px"><table class="data-table"><thead><tr><th>Item</th><th>Quantity</th><th>Issued by</th><th>Time</th></tr></thead><tbody>${recentIssues.map(issue=>{const item=allItems.find(row=>row.id===issue.inventory_id);return `<tr><td>${escapeHtml(item?.name || 'Inventory item')}</td><td>${Number(issue.quantity)} ${escapeHtml(item?.unit || '')}</td><td>${escapeHtml(issue.issued_by_name)}</td><td>${escapeHtml(new Date(issue.created_at).toLocaleString())}</td></tr>`}).join('')}</tbody></table></div>` : '<p class="empty-row">No lab issues recorded yet.</p>'}</details>

    <div class="filter-row">
      <div class="chips">
        <button class="chip ${activeFilter === 'all' ? 'active' : ''}" data-filter="all">All</button>
        <button class="chip ${activeFilter === 'low' ? 'active' : ''}" data-filter="low">Low stock</button>
        <button class="chip ${activeFilter === 'out' ? 'active' : ''}" data-filter="out">Out of stock</button>
      </div>
      <input type="search" id="inv-search" class="search-input"
             placeholder="Search item, category, vendor…" value="${escapeAttr(searchQuery)}" />
    </div>

    <div class="table-wrap neu-card desktop-only">
      <table class="data-table">
        <thead>
          <tr>
            <th>Item</th>
            <th>Category</th>
            <th>Available</th>
            <th>Issued to lab</th>
            <th>Min</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody id="inv-rows">${renderRows(page.items)}</tbody>
      </table>
    </div>

    <div class="mobile-cases mobile-only" id="inv-rows-mobile">
      ${renderMobileRows(page.items)}
    </div>
    <div id="inventory-pagination">${renderPagination(page, 'inventory')}</div>

    <div id="modal-root"></div>
  `;
}

// ---------- Wiring ----------
export function wireInventory() {
  document.querySelectorAll('.chip[data-filter]').forEach(chip => {
    chip.addEventListener('click', () => {
      activeFilter = chip.dataset.filter;
      inventoryPage = 1;
      document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      paint();
    });
  });

  const search = document.getElementById('inv-search');
  let timer;
  search?.addEventListener('input', e => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      searchQuery = e.target.value.trim();
      inventoryPage = 1;
      paint();
    }, 180);
  });

  document.getElementById('new-item-btn')?.addEventListener('click', () => openForm());

  const appRoot = document.getElementById('app');
  appRoot.addEventListener('click', async (e) => {
    const pageButton = e.target.closest('button[data-list-page="inventory"]');
    if (pageButton) { inventoryPage = Number(pageButton.dataset.page); paint(); document.querySelector('#inventory-pagination [aria-current="page"]')?.focus(); return; }
    const issueBtn = e.target.closest('button[data-action="issue"]');
    if (issueBtn) { e.stopPropagation(); const item=allItems.find(x=>x.id===issueBtn.dataset.id); if(item) openIssue(item); return; }
    const stockBtn = e.target.closest('button[data-action="inc"], button[data-action="dec"]');
    if (stockBtn) {
      e.stopPropagation();
      const delta = stockBtn.dataset.action === 'inc' ? 1 : -1;
      await adjustStock(stockBtn.dataset.id, delta);
      return;
    }

    const kebab = e.target.closest('button[data-action="menu"]');
    if (kebab) {
      e.stopPropagation();
      const item = allItems.find(x => x.id === kebab.dataset.id);
      if (item) openActions(item);
      return;
    }

    const row = e.target.closest('tr[data-id], .inv-row[data-id]');
    if (row) {
      const item = allItems.find(x => x.id === row.dataset.id);
      if (item && ['admin', 'management'].includes(document.body.dataset.role)) openForm(item);
    }
  });
}

async function adjustStock(id, delta) {
  const item = allItems.find(x => x.id === id);
  if (!item) return;
  const next = (Number(item.quantity) || 0) + delta;
  if (next < 0) {
    notify('Stock cannot go below zero', { type: 'error' });
    return;
  }
  const { error } = await supabase.rpc('adjust_inventory_stock', {
    p_inventory_id: id,
    p_quantity_change: delta,
    p_note: `Inventory screen ${delta > 0 ? 'increase' : 'decrease'}`,
  });
  if (error) {
    // Keep stock usable before the ledger migration is deployed. Once installed,
    // the RPC is used; the database trigger also audits this legacy fallback.
    if (error.code !== 'PGRST202' && !/could not find the function/i.test(error.message || '')) {
      notify(error.message, { type: 'error' });
      return;
    }
    const { error: updateError } = await supabase.from('inventory').update({ quantity: next }).eq('id', id);
    if (updateError) {
      notify(updateError.message, { type: 'error' });
      return;
    }
  }
  notify(`${item.name} stock updated`);
  await refreshAll();
}

// ---------- Issue stock to the lab ----------
function openIssue(item) {
  const root=document.getElementById('modal-root');
  root.innerHTML=`<div class="case-modal-backdrop" id="issue-modal"><div class="case-modal" role="dialog" aria-modal="true" aria-label="Issue stock to lab">
    <div class="case-modal-header"><div><div class="case-modal-eyebrow">Stock issue</div><h3>Issue ${escapeHtml(item.name)} to lab</h3></div><button type="button" class="modal-close" id="issue-close" aria-label="Close">×</button></div>
    <form id="issue-form"><div class="form-section"><p><b>${Number(item.quantity)||0} ${escapeHtml(item.unit||'')}</b> available in store</p>
      <label class="field"><span>Quantity to issue</span><input type="number" id="issue-quantity" min="0.01" max="${Number(item.quantity)||0}" step="0.01" required></label>
      <label class="field"><span>Note (optional)</span><input type="text" id="issue-note" maxlength="500" placeholder="Work area or brief reference"></label>
      <p class="stock-unit">Your account and issue time are recorded automatically. This records transfer to the lab, not consumption.</p></div>
      <div class="case-modal-actions"><button type="button" class="btn-ghost" id="issue-cancel">Cancel</button><button type="submit" class="btn-primary" id="issue-submit">Issue stock</button></div><p class="auth-msg" id="issue-msg"></p>
    </form></div></div>`;
  const close=()=>root.innerHTML=''; root.querySelector('#issue-close').onclick=close; root.querySelector('#issue-cancel').onclick=close;
  root.querySelector('#issue-modal').addEventListener('click',e=>{if(e.target.id==='issue-modal')close();});
  root.querySelector('#issue-form').addEventListener('submit',async e=>{
    e.preventDefault(); const btn=root.querySelector('#issue-submit'); btn.disabled=true; btn.textContent='Recording…';
    const {error}=await supabase.rpc('issue_inventory_to_lab',{p_inventory_id:item.id,p_quantity:Number(root.querySelector('#issue-quantity').value),p_note:root.querySelector('#issue-note').value.trim()||null});
    if(error){root.querySelector('#issue-msg').textContent=error.message;root.querySelector('#issue-msg').className='auth-msg error';btn.disabled=false;btn.textContent='Issue stock';return;}
    close(); notify(`${item.name} issued to lab`); await refreshAll();
  });
}

// ---------- Actions menu ----------
function openActions(item) {
  document.getElementById('kebab-menu-root')?.remove();
  const menu = document.createElement('div');
  menu.id = 'kebab-menu-root';
  menu.className = 'kebab-menu-root';
  menu.innerHTML = `
    <div class="kebab-backdrop"></div>
    <div class="kebab-sheet">
      <button class="kebab-action" data-action="edit">Edit item</button>
      <button class="kebab-action danger" data-action="delete">Delete</button>
    </div>
  `;
  document.body.appendChild(menu);
  const close = () => menu.remove();
  menu.querySelector('.kebab-backdrop').addEventListener('click', close);

  menu.querySelector('[data-action="edit"]').onclick = () => { close(); openForm(item); };

  menu.querySelector('[data-action="delete"]').onclick = async () => {
    close();
    if (!await showConfirm(`Delete "${item.name}"? This cannot be undone.`, { title: 'Delete inventory item?', confirmLabel: 'Delete item', danger: true })) return;
    const { error } = await supabase.from('inventory').delete().eq('id', item.id);
    if (error) { notify(error.message, { type: 'error' }); return; }
    notify('Inventory item deleted');
    await refreshAll();
  };
}

// ---------- Form ----------
function renderForm(item = null) {
  const isEdit = !!item;
  const it = item ?? {
    name: '', category: '', unit: 'box', quantity: 0,
    min_quantity: 0, vendor: '', notes: '',
  };

  return `
    <div class="case-modal-backdrop" id="inv-modal">
      <div class="case-modal" role="dialog" aria-modal="true" aria-label="Inventory item dialog">
        <div class="case-modal-header">
          <div>
            <div class="case-modal-eyebrow">${isEdit ? 'Edit item' : 'New item'}</div>
            <h3>${isEdit ? escapeHtml(it.name) : 'Add Inventory Item'}</h3>
          </div>
          <button type="button" class="modal-close" id="inv-close" aria-label="Close inventory item form"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#close"/></svg></button>
        </div>

        <form id="inv-form">
          <div class="form-section">
            <div class="form-grid">
              <label class="field field-wide"><span>Item name</span>
                <input type="text" id="i-name" value="${escapeAttr(it.name)}" required /></label>
              <label class="field"><span>Category</span>
                <select id="i-category">
                  <option value="">— Select —</option>
                  ${CATEGORIES.map(c => `<option value="${escapeAttr(c)}" ${it.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
                </select></label>
              <label class="field"><span>Unit</span>
                <select id="i-unit">
                  ${UNITS.map(u => `<option value="${escapeAttr(u)}" ${it.unit === u ? 'selected' : ''}>${escapeHtml(u)}</option>`).join('')}
                </select></label>
              <label class="field"><span>Quantity on hand</span>
                <input type="number" step="0.01" min="0" id="i-quantity" value="${it.quantity}" required /></label>
              <label class="field"><span>Minimum threshold</span>
                <input type="number" step="0.01" min="0" id="i-min" value="${it.min_quantity}" required /></label>
              <label class="field field-wide"><span>Vendor</span>
                <input type="text" id="i-vendor" value="${escapeAttr(it.vendor ?? '')}" /></label>
              <label class="field field-wide"><span>Notes</span>
                <textarea id="i-notes" rows="2">${escapeHtml(it.notes ?? '')}</textarea></label>
            </div>
          </div>

          <div class="case-modal-actions">
            <button type="button" class="btn-ghost" id="inv-cancel">Cancel</button>
            <button type="submit" class="btn-primary" id="inv-save">${isEdit ? 'Save changes' : 'Add item'}</button>
          </div>
          <p class="auth-msg" id="inv-msg"></p>
        </form>
      </div>
    </div>
  `;
}

function openForm(item = null) {
  const root = document.getElementById('modal-root');
  root.innerHTML = renderForm(item);
  wireForm(item);
}

function wireForm(item) {
  const root = document.getElementById('modal-root');
  const close = () => root.innerHTML = '';
  root.querySelector('#inv-close').onclick = close;
  root.querySelector('#inv-cancel').onclick = close;
  root.querySelector('.case-modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'inv-modal') close();
  });

  root.querySelector('#inv-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = root.querySelector('#inv-msg');
    const btn = root.querySelector('#inv-save');
    msg.textContent = ''; msg.className = 'auth-msg';
    btn.disabled = true; btn.textContent = 'Saving…';

    const payload = {
      name: root.querySelector('#i-name').value.trim(),
      category: root.querySelector('#i-category').value || null,
      unit: root.querySelector('#i-unit').value,
      quantity: Number(root.querySelector('#i-quantity').value) || 0,
      min_quantity: Number(root.querySelector('#i-min').value) || 0,
      vendor: root.querySelector('#i-vendor').value.trim() || null,
      notes: root.querySelector('#i-notes').value.trim() || null,
    };

    const { error } = item
      ? await supabase.from('inventory').update(payload).eq('id', item.id)
      : await supabase.from('inventory').insert(payload);

    if (error) {
      msg.textContent = error.message;
      msg.className = 'auth-msg error';
      notify(error.message, { type: 'error' });
      btn.disabled = false;
      btn.textContent = item ? 'Save changes' : 'Add item';
      return;
    }

    close();
    if (!item) inventoryPage = 1;
    notify(item ? 'Inventory item updated' : 'Inventory item added');
    await refreshAll();
  });
}

// ---------- Paint / refresh ----------
function paint() {
  const filtered = filterItems();
  const page = pageWindow(filtered, inventoryPage);
  inventoryPage = page.page;
  const dt = document.getElementById('inv-rows');
  const mb = document.getElementById('inv-rows-mobile');
  const pagination = document.getElementById('inventory-pagination');
  if (dt) dt.innerHTML = renderRows(page.items);
  if (mb) mb.innerHTML = renderMobileRows(page.items);
  if (pagination) pagination.innerHTML = renderPagination(page, 'inventory');
}

async function refreshAll() {
  await loadData();
  paint();
  const s = computeStats(allItems);
  const stats = document.querySelector('.stats-row');
  if (stats) {
    stats.innerHTML = [
      statCard('Total items', s.total),
      statCard('Low stock', s.low, s.low ? 'warning' : ''),
      statCard('Out of stock', s.out, s.out ? 'danger' : ''),
      statCard('Categories', new Set(allItems.map(i => i.category).filter(Boolean)).size),
    ].join('');
  }
}