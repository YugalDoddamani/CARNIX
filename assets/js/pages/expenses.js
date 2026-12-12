import { supabase } from '../supabase.js?v=20261212-ui';
import { notify } from '../ui-feedback.js?v=20261212-1';
import { pageWindow, renderPagination } from '../list-pagination.js?v=20261212-list-1';
import { buildMaterialPurchaseArgs, isEligiblePurchaseItem, PURCHASE_INVENTORY_CATEGORIES, PURCHASE_UNITS, STOCK_EXPENSE_CATEGORIES } from '../inventory-purchases.js?v=20261212-purchases-1';

let allExpenses = [];
let allInventory = [];
let inventoryMovementsAvailable = false;
let expensesPage = 1;
let activeCategory = 'all';
let activeMonth = ''; // YYYY-MM, empty = all
let searchQuery = '';

const today = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

const currentMonth = () => today().slice(0, 7);

const CATEGORIES = [
  'Fuel & Transport',
  'Consumables',
  'Materials',
  'Equipment',
  'Software',
  'Improvement',
  'Asset',
  'Rent',
  'Utilities',
  'Salary',
  'Marketing',
  'Other',
];

const PAYMENT_TYPES = ['One time', 'EMI', 'Recurring'];
const PAID_FROM = ['Kotak', 'Yugal', 'Muskan', 'Cash', 'Other'];

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}
const escapeAttr = escapeHtml;

function fmtShort(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}
function fmtLong(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

// ---------- Load ----------
async function loadData() {
  const [expensesResult, inventoryResult] = await Promise.all([
    supabase.from('expenses').select('*').order('date', { ascending: false }).limit(1000),
    supabase.from('inventory').select('id, name, category, unit, quantity').order('name', { ascending: true }),
  ]);
  if (expensesResult.error) throw expensesResult.error;
  if (inventoryResult.error) throw inventoryResult.error;
  const expenses = expensesResult.data ?? [];
  allInventory = inventoryResult.data ?? [];
  const expenseIds = expenses.map(expense => expense.id);
  const movementResults = expenseIds.length
    ? await Promise.all(Array.from({ length: Math.ceil(expenseIds.length / 100) }, (_, index) =>
      supabase.from('inventory_movements')
        .select('id, source_expense_id, inventory_id, quantity_change, unit_cost')
        .in('source_expense_id', expenseIds.slice(index * 100, index * 100 + 100))
    ))
    : [await supabase.from('inventory_movements').select('id').limit(1)];
  inventoryMovementsAvailable = movementResults.every(result => !result.error);
  const inventoryById = new Map(allInventory.map(item => [item.id, item]));
  const movements = expenseIds.length ? movementResults.flatMap(result => result.data ?? []) : [];
  const movementsByExpense = new Map(movements.map(movement => [movement.source_expense_id, {
    ...movement, item: inventoryById.get(movement.inventory_id),
  }]));
  allExpenses = expenses.map(expense => ({
    ...expense, inventoryMovement: movementsByExpense.get(expense.id) ?? null,
  }));
}

// ---------- Compute ----------
function computeStats(list) {
  const monthKey = currentMonth();
  const thisMonth = list.filter(e => (e.date ?? '').startsWith(monthKey));
  const sum = arr => arr.reduce((s, e) => s + Number(e.amount || 0), 0);
  return {
    total: sum(list),
    thisMonth: sum(thisMonth),
    thisMonthCount: thisMonth.length,
    assets: sum(list.filter(e => e.is_asset)),
  };
}

function filterExpenses() {
  let list = allExpenses;
  if (activeCategory !== 'all') list = list.filter(e => e.category === activeCategory);
  if (activeMonth) list = list.filter(e => (e.date ?? '').startsWith(activeMonth));
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    list = list.filter(e =>
      (e.vendor ?? '').toLowerCase().includes(q) ||
      (e.description ?? '').toLowerCase().includes(q) ||
      (e.category ?? '').toLowerCase().includes(q)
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

// ---------- Table rows ----------
function renderRows(list) {
  if (!list.length) {
    return `<tr><td colspan="7" class="empty-row">No expenses to show</td></tr>`;
  }
  return list.map(e => `
    <tr data-id="${e.id}" class="expense-row">
      <td data-label="Date">${fmtShort(e.date)}</td>
      <td data-label="Category">
        <span class="badge badge-neutral">${escapeHtml(e.category)}</span>
      </td>
      <td data-label="Vendor / Description">
        <div class="cell-main">${escapeHtml(e.vendor || '—')}</div>
        ${e.description && e.description !== 'Null' ? `<div class="cell-sub">${escapeHtml(e.description)}</div>` : ''}
        ${e.inventoryMovement ? `<div class="cell-sub">Stock received: ${Number(e.inventoryMovement.quantity_change)} ${escapeHtml(e.inventoryMovement.item?.unit || '')} · ${escapeHtml(e.inventoryMovement.item?.name || 'inventory item')}</div>` : ''}
      </td>
      <td data-label="Paid from">${escapeHtml(e.paid_from || '—')}</td>
      <td data-label="Amount" class="num"><b>₹${Number(e.amount).toFixed(2)}</b></td>
      <td data-label="Type">
        ${e.is_asset ? '<span class="badge badge-success">Asset</span>' : ''}
        ${e.inventoryMovement ? '<span class="badge badge-success">Stock receipt</span>' : ''}
        ${e.frequency ? `<span class="badge badge-neutral">${escapeHtml(e.frequency)}</span>` : ''}
      </td>
      <td data-label="" class="row-actions">
        <button class="kebab-btn" data-action="menu" data-id="${e.id}" aria-label="Actions">⋯</button>
      </td>
    </tr>
  `).join('');
}

// ---------- List view ----------
export async function renderExpenses() {
  await loadData();
  const s = computeStats(allExpenses);
  const filtered = filterExpenses();
  const page = pageWindow(filtered, expensesPage);
  expensesPage = page.page;

  return `
    <div class="ops-page-heading">
      <div><span class="page-kicker">FINANCE / COSTS</span><h1>Expenses</h1><p>Record and review the lab’s operating costs.</p></div>
      <button class="btn-primary" id="new-expense-btn"><span aria-hidden="true">＋</span> New expense</button>
    </div>

    <div class="stats-row">
      ${statCard('This month', '₹' + s.thisMonth.toFixed(0), 'primary')}
      ${statCard('Entries this month', s.thisMonthCount)}
      ${statCard('Total logged', '₹' + s.total.toFixed(0), 'warning')}
      ${statCard('Assets', '₹' + s.assets.toFixed(0))}
    </div>

    <div class="filter-row">
      <div class="chips">
        <button class="chip ${activeCategory === 'all' ? 'active' : ''}" data-cat="all">All</button>
        ${CATEGORIES.map(c => `
          <button class="chip ${activeCategory === c ? 'active' : ''}" data-cat="${escapeAttr(c)}">${escapeHtml(c)}</button>
        `).join('')}
      </div>
      <div class="filter-row-right">
        <input type="month" id="exp-month" class="search-input" value="${escapeAttr(activeMonth)}" />
        <input type="search" id="exp-search" class="search-input" placeholder="Search vendor, description…" value="${escapeAttr(searchQuery)}" />
      </div>
    </div>

    <div class="table-wrap neu-card desktop-only">
      <table class="data-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Category</th>
            <th>Vendor / Description</th>
            <th>Paid from</th>
            <th class="num">Amount</th>
            <th>Type</th>
            <th></th>
          </tr>
        </thead>
        <tbody id="expense-rows">${renderRows(page.items)}</tbody>
      </table>
    </div>

    <div class="mobile-cases mobile-only" id="expense-rows-mobile">
      ${renderMobileRows(page.items)}
    </div>
    <div id="expenses-pagination">${renderPagination(page, 'expenses')}</div>

    <div id="modal-root"></div>
  `;
}

function renderMobileRows(list) {
  if (!list.length) return `<div class="empty-row">No expenses to show</div>`;
  return list.map(e => `
    <div class="mcase-row" data-id="${e.id}">
      <div class="mcase-head">
        <b class="mcase-doctor">${escapeHtml(e.vendor || e.category)}</b>
        <button class="kebab-btn" data-action="menu" data-id="${e.id}" aria-label="Actions">⋯</button>
      </div>
      <div class="mcase-type">${escapeHtml(e.description && e.description !== 'Null' ? e.description : e.category)}</div>
      <div class="mcase-dates">
        <span>${fmtShort(e.date)}</span>
        ${e.paid_from ? `<span class="mcase-arrow">·</span><span>${escapeHtml(e.paid_from)}</span>` : ''}
      </div>
      <div class="mcase-badges">
        <span class="badge badge-neutral">₹${Number(e.amount).toFixed(0)}</span>
        ${e.is_asset ? '<span class="badge badge-success">Asset</span>' : ''}
        ${e.inventoryMovement ? '<span class="badge badge-success">Stock receipt</span>' : ''}
      </div>
    </div>
  `).join('');
}

// ---------- Wiring ----------
export function wireExpenses() {
  document.querySelectorAll('.chip[data-cat]').forEach(chip => {
    chip.addEventListener('click', () => {
      activeCategory = chip.dataset.cat;
      expensesPage = 1;
      document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      paintRows();
    });
  });

  const monthInput = document.getElementById('exp-month');
  monthInput?.addEventListener('change', () => {
    activeMonth = monthInput.value || '';
    expensesPage = 1;
    paintRows();
  });

  const search = document.getElementById('exp-search');
  let timer;
  search?.addEventListener('input', e => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      searchQuery = e.target.value.trim();
      expensesPage = 1;
      paintRows();
    }, 180);
  });

  document.getElementById('new-expense-btn')?.addEventListener('click', () => openForm());

   const appRoot = document.getElementById('app');
  appRoot.addEventListener('click', (e) => {
    const pageButton = e.target.closest('button[data-list-page="expenses"]');
    if (pageButton) { expensesPage = Number(pageButton.dataset.page); paintRows(); document.querySelector('#expenses-pagination [aria-current="page"]')?.focus(); return; }
    // Kebab → actions menu
    const kebab = e.target.closest('button[data-action="menu"]');
    if (kebab) {
      e.stopPropagation();
      const exp = allExpenses.find(x => x.id === kebab.dataset.id);
      if (exp) openActions(exp);
      return;
    }

    // Row click → open edit form directly
    const row = e.target.closest('tr[data-id], .mcase-row[data-id]');
    if (row) {
      const exp = allExpenses.find(x => x.id === row.dataset.id);
      if (exp) openForm(exp);
    }
  });

  function paintRows() {
    const filtered = filterExpenses();
    const page = pageWindow(filtered, expensesPage);
    expensesPage = page.page;
    const dt = document.getElementById('expense-rows');
    const mb = document.getElementById('expense-rows-mobile');
    const pagination = document.getElementById('expenses-pagination');
    if (dt) dt.innerHTML = renderRows(page.items);
    if (mb) mb.innerHTML = renderMobileRows(page.items);
    if (pagination) pagination.innerHTML = renderPagination(page, 'expenses');

    const s = computeStats(allExpenses);
    const stats = document.querySelector('.stats-row');
    if (stats) {
      stats.innerHTML = [
        statCard('This month', '₹' + s.thisMonth.toFixed(0), 'primary'),
        statCard('Entries this month', s.thisMonthCount),
        statCard('Total logged', '₹' + s.total.toFixed(0), 'warning'),
        statCard('Assets', '₹' + s.assets.toFixed(0)),
      ].join('');
    }
  }
}

// ---------- Actions menu ----------
function openActions(exp) {
  document.getElementById('kebab-menu-root')?.remove();
  const menu = document.createElement('div');
  menu.id = 'kebab-menu-root'; menu.className = 'kebab-menu-root';
  menu.innerHTML = `
    <div class="kebab-backdrop"></div>
    <div class="kebab-sheet">
      ${exp.inventoryMovement
        ? '<div class="kebab-action" aria-disabled="true">Stock receipt · locked</div>'
        : '<button class="kebab-action" data-action="edit">Edit</button><button class="kebab-action danger" data-action="delete">Delete</button>'}
    </div>`;
  document.body.appendChild(menu);
  const close = () => menu.remove();
  menu.querySelector('.kebab-backdrop').addEventListener('click', close);
  menu.querySelector('[data-action="edit"]')?.addEventListener('click', () => { close(); openForm(exp); });
  menu.querySelector('[data-action="delete"]')?.addEventListener('click', async () => {
    close();
    if (!confirm(`Delete "${exp.vendor || exp.category}" · ₹${Number(exp.amount).toFixed(2)}?`)) return;
    const { error } = await supabase.from('expenses').delete().eq('id', exp.id);
    if (error) { notify(error.message, { type: 'error' }); return; }
    notify('Expense deleted'); await refreshAll();
  });
}

// ---------- Form (modal) ----------
function renderForm(exp = null) {
  const isEdit = !!exp;
  const e = exp ?? {
    date: today(), category: '', vendor: '', description: '', amount: '',
    payment_type: 'One time', status: 'Paid', paid_from: '', frequency: '',
    is_asset: false, notes: '',
  };
  const lockedReceipt = !!e.inventoryMovement;
  if (lockedReceipt) {
    const movement = e.inventoryMovement;
    return `
      <div class="case-modal-backdrop" id="expense-modal">
        <div class="case-modal">
          <div class="case-modal-header"><div><div class="case-modal-eyebrow">Recorded stock receipt</div><h3>${escapeHtml(e.vendor || e.category)}</h3></div><button class="modal-close" id="exp-close">×</button></div>
          <div class="form-section"><p>This purchase added <b>${Number(movement.quantity_change)} ${escapeHtml(movement.item?.unit || '')}</b> of <b>${escapeHtml(movement.item?.name || 'inventory item')}</b> to stock.</p><p>Receipt expenses are locked to keep the expense and inventory ledger in sync. Use an inventory adjustment to correct stock.</p></div>
          <div class="case-modal-actions"><button type="button" class="btn-primary" id="exp-cancel">Done</button></div>
        </div>
      </div>`;
  }
  const eligibleItems = allInventory.filter(isEligiblePurchaseItem);
  const canReceiveStock = !isEdit && inventoryMovementsAvailable;
  return `
    <div class="case-modal-backdrop" id="expense-modal">
      <div class="case-modal">
        <div class="case-modal-header">
          <div><div class="case-modal-eyebrow">${isEdit ? 'Edit expense' : 'New expense'}</div><h3>${isEdit ? escapeHtml(e.vendor || e.category) : 'Add Expense'}</h3></div>
          <button class="modal-close" id="exp-close">×</button>
        </div>
        <form id="exp-form">
          <div class="form-section"><div class="form-grid">
            <label class="field"><span>Date</span><input type="date" id="x-date" value="${escapeAttr(e.date ?? '')}" required /></label>
            <label class="field"><span>Amount (₹)</span><input type="number" step="0.01" min="0.01" id="x-amount" value="${escapeAttr(e.amount ?? '')}" required /></label>
            <label class="field"><span>Category</span><select id="x-category" required><option value="">— Select —</option>${CATEGORIES.map(c => `<option value="${escapeAttr(c)}" ${e.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}</select></label>
            <label class="field"><span>Vendor</span><input type="text" id="x-vendor" value="${escapeAttr(e.vendor ?? '')}" list="vendor-list" /><datalist id="vendor-list">${[...new Set(allExpenses.map(x => x.vendor).filter(Boolean))].sort().map(v => `<option value="${escapeAttr(v)}"></option>`).join('')}</datalist></label>
            <label class="field field-wide"><span>Description</span><input type="text" id="x-description" value="${escapeAttr(e.description ?? '')}" /></label>
            <label class="field"><span>Payment type</span><select id="x-payment-type">${PAYMENT_TYPES.map(p => `<option value="${escapeAttr(p)}" ${e.payment_type === p ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('')}</select></label>
            <label class="field"><span>Paid from</span><select id="x-paid-from"><option value="">— Select —</option>${PAID_FROM.map(p => `<option value="${escapeAttr(p)}" ${e.paid_from === p ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('')}</select></label>
            <label class="field"><span>Frequency</span><select id="x-frequency"><option value="">None</option><option value="Repeating" ${e.frequency === 'Repeating' ? 'selected' : ''}>Repeating</option><option value="Recurring" ${e.frequency === 'Recurring' ? 'selected' : ''}>Recurring</option></select></label>
            <label class="field"><span>Status</span><select id="x-status"><option value="Paid" ${e.status === 'Paid' ? 'selected' : ''}>Paid</option><option value="Pending" ${e.status === 'Pending' ? 'selected' : ''}>Pending</option></select></label>
            <label class="field field-checkbox field-wide"><input type="checkbox" id="x-is-asset" ${e.is_asset ? 'checked' : ''} /><span>This is an asset</span></label>
            <label class="field field-wide"><span>Notes</span><textarea id="x-notes" rows="2">${escapeHtml(e.notes ?? '')}</textarea></label>
          </div></div>
          ${canReceiveStock ? `
            <div class="form-section" id="stock-receipt-section" hidden>
              <label class="field field-checkbox field-wide"><input type="checkbox" id="x-stock-receipt" /><span>Receive this purchase into inventory</span></label>
              <p class="field-hint">The expense and stock receipt are saved together. Equipment and assets are not treated as consumables.</p>
              <div id="stock-receipt-fields" hidden>
                <label class="field"><span>Inventory item</span><select id="x-inventory-id"><option value="">＋ Create a new inventory item</option>${eligibleItems.map(item => `<option value="${escapeAttr(item.id)}">${escapeHtml(item.name)} · ${Number(item.quantity)} ${escapeHtml(item.unit || '')} on hand</option>`).join('')}</select></label>
                <div class="form-grid" id="stock-new-item-fields">
                  <label class="field field-wide"><span>New item name</span><input type="text" id="x-new-item-name" maxlength="120" /></label>
                  <label class="field"><span>Inventory category</span><select id="x-new-item-category">${PURCHASE_INVENTORY_CATEGORIES.map(c => `<option value="${escapeAttr(c)}" ${c === 'Consumables' ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}</select></label>
                  <label class="field"><span>Unit</span><select id="x-new-item-unit">${PURCHASE_UNITS.map(u => `<option value="${escapeAttr(u)}">${escapeHtml(u)}</option>`).join('')}</select></label>
                </div>
                <label class="field"><span>Quantity received</span><input type="number" id="x-stock-quantity" min="0.01" max="99999999.99" step="0.01" value="1" /></label>
                <p class="field-hint" id="stock-selected-item-hint"></p>
              </div>
            </div>` : (isEdit ? '' : `<div class="form-section"><p class="field-hint">Stock receipt workflow is not available yet. Apply the inventory purchase receipts database migration to enable atomic receipts.</p></div>`)}
          <div class="case-modal-actions"><button type="button" class="btn-ghost" id="exp-cancel">Cancel</button><button type="submit" class="btn-primary" id="exp-save">${isEdit ? 'Save changes' : 'Add expense'}</button></div>
          <p class="auth-msg" id="exp-msg"></p>
        </form>
      </div>
    </div>`;
}

function openForm(exp = null) {
  const root = document.getElementById('modal-root');
  root.innerHTML = renderForm(exp);
  wireForm(exp);
}

function wireForm(exp) {
  const root = document.getElementById('modal-root');
  const close = () => root.innerHTML = '';
  root.querySelector('#exp-close').onclick = close;
  root.querySelector('#exp-cancel').onclick = close;
  root.querySelector('.case-modal-backdrop').addEventListener('click', e => { if (e.target.id === 'expense-modal') close(); });
  const dateInput = root.querySelector('#x-date');
  dateInput?.addEventListener('click', () => { if (typeof dateInput.showPicker === 'function') { try { dateInput.showPicker(); } catch {} } });

  const category = root.querySelector('#x-category');
  const receiptSection = root.querySelector('#stock-receipt-section');
  const receiptToggle = root.querySelector('#x-stock-receipt');
  const receiptFields = root.querySelector('#stock-receipt-fields');
  const inventorySelect = root.querySelector('#x-inventory-id');
  const newItemFields = root.querySelector('#stock-new-item-fields');
  const stockQty = root.querySelector('#x-stock-quantity');
  const setReceiptVisibility = () => {
    if (receiptSection) {
      const newCategory = root.querySelector('#x-new-item-category');
      if (newCategory && ['Consumables', 'Materials'].includes(newCategory.value) && ['Consumables', 'Materials'].includes(category.value)) newCategory.value = category.value;
      const eligibleCategory = STOCK_EXPENSE_CATEGORIES.has(category.value);
      receiptSection.hidden = !eligibleCategory;
      if (!eligibleCategory && receiptToggle?.checked) { receiptToggle.checked = false; if (receiptFields) receiptFields.hidden = true; if (stockQty) stockQty.required = false; }
    }
    if (receiptToggle?.checked && receiptFields) receiptFields.hidden = false;
  };
  const setItemFields = () => {
    const creating = !inventorySelect?.value;
    if (newItemFields) newItemFields.hidden = !creating;
    const name = root.querySelector('#x-new-item-name');
    if (name) name.required = creating && !!receiptToggle?.checked;
    const selected = allInventory.find(item => item.id === inventorySelect?.value);
    const hint = root.querySelector('#stock-selected-item-hint');
    if (hint) hint.textContent = selected ? `Unit: ${selected.unit || 'not set'} · current stock: ${Number(selected.quantity)} ${selected.unit || ''}` : 'New item starts at zero; this receipt adds the quantity below.';
  };
  category?.addEventListener('change', () => { setReceiptVisibility(); setItemFields(); });
  receiptToggle?.addEventListener('change', () => {
    if (receiptFields) receiptFields.hidden = !receiptToggle.checked;
    if (stockQty) stockQty.required = receiptToggle.checked;
    setItemFields();
  });
  inventorySelect?.addEventListener('change', setItemFields);
  setReceiptVisibility(); setItemFields();

  const form = root.querySelector('#exp-form');
  if (!form) return; // linked stock receipts render a read-only summary
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const msg = root.querySelector('#exp-msg');
    const btn = root.querySelector('#exp-save');
    msg.textContent = ''; msg.className = 'auth-msg'; btn.disabled = true; btn.textContent = 'Saving…';
    const payload = {
      date: root.querySelector('#x-date').value,
      category: category.value,
      vendor: root.querySelector('#x-vendor').value.trim() || null,
      description: root.querySelector('#x-description').value.trim() || null,
      amount: Number(root.querySelector('#x-amount').value),
      payment_type: root.querySelector('#x-payment-type').value,
      paid_from: root.querySelector('#x-paid-from').value || null,
      frequency: root.querySelector('#x-frequency').value || null,
      status: root.querySelector('#x-status').value,
      is_asset: root.querySelector('#x-is-asset').checked,
      notes: root.querySelector('#x-notes').value.trim() || null,
    };
    let error;
    if (receiptToggle?.checked) {
      try {
        const itemId = inventorySelect.value || null;
        const newItem = itemId ? null : {
          name: root.querySelector('#x-new-item-name').value.trim(),
          category: root.querySelector('#x-new-item-category').value,
          unit: root.querySelector('#x-new-item-unit').value,
        };
        const args = buildMaterialPurchaseArgs(payload, { inventoryId: itemId, newItem, quantity: Number(stockQty.value) });
        const result = await supabase.rpc('record_material_purchase', args);
        error = result.error;
      } catch (validationError) {
        error = validationError;
      }
    } else {
      const result = exp
        ? await supabase.from('expenses').update(payload).eq('id', exp.id)
        : await supabase.from('expenses').insert(payload);
      error = result.error;
    }
    if (error) {
      msg.textContent = error.message; msg.className = 'auth-msg error'; notify(error.message, { type: 'error' });
      btn.disabled = false; btn.textContent = exp ? 'Save changes' : 'Add expense'; return;
    }
    close(); if (!exp) expensesPage = 1;
    notify(receiptToggle?.checked ? 'Purchase recorded and stock received' : (exp ? 'Expense updated' : 'Expense added'));
    await refreshAll();
  });
}

// ---------- Refresh ----------
async function refreshAll() {
  await loadData();
  const filtered = filterExpenses();
  const page = pageWindow(filtered, expensesPage);
  expensesPage = page.page;
  const dt = document.getElementById('expense-rows');
  const mb = document.getElementById('expense-rows-mobile');
  const pagination = document.getElementById('expenses-pagination');
  if (dt) dt.innerHTML = renderRows(page.items);
  if (mb) mb.innerHTML = renderMobileRows(page.items);
  if (pagination) pagination.innerHTML = renderPagination(page, 'expenses');

  const s = computeStats(allExpenses);
  const stats = document.querySelector('.stats-row');
  if (stats) {
    stats.innerHTML = [
      statCard('This month', '₹' + s.thisMonth.toFixed(0), 'primary'),
      statCard('Entries this month', s.thisMonthCount),
      statCard('Total logged', '₹' + s.total.toFixed(0), 'warning'),
      statCard('Assets', '₹' + s.assets.toFixed(0)),
    ].join('');
  }
}