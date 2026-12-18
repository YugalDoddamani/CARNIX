import { supabase } from '../supabase.js?v=20261212-ui';
import { formatMoney } from '../formatting.js';
import { showConfirm } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { notify } from '../ui-feedback.js?v=20261220-onyx-dismiss';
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
const monthLabel = value => {
  const [year, month] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};
function renderExpenseMonthOptions() {
  const months = [...new Set([...allExpenses.map(expense => expense.date?.slice(0, 7)), activeMonth].filter(Boolean))].sort().reverse();
  return `<option value="">All months</option>${months.map(month => `<option value="${escapeAttr(month)}" ${activeMonth === month ? 'selected' : ''}>${escapeHtml(monthLabel(month))}</option>`).join('')}`;
}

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

const PAYMENT_TYPES = ['One time', 'EMI'];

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
    supabase.from('inventory').select('id, name, category, unit, quantity, min_quantity').order('name', { ascending: true }),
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
function renderExpenseEmptyState() {
  const filtered = Boolean(searchQuery || activeCategory !== 'all' || activeMonth);
  return filtered
    ? `<div class="case-empty-state"><strong>No matching expenses</strong><p>Try another search or clear the current filters.</p><button type="button" class="btn-ghost" data-clear-expense-filters>Clear search &amp; filters</button></div>`
    : '<div class="case-empty-state"><strong>No expenses yet</strong><p>Record an expense to start tracking lab costs.</p></div>';
}

function renderRows(list) {
  if (!list.length) {
    return `<tr><td colspan="6">${renderExpenseEmptyState()}</td></tr>`;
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
      <td data-label="Amount" class="num"><b>${formatMoney(e.amount)}</b></td>
      <td data-label="Stock receipt">${e.inventoryMovement ? '<span class="badge badge-success">Received</span>' : '—'}</td>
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

    <div class="stats-row expenses-stats-row">
      ${statCard('This month', formatMoney(s.thisMonth), 'primary')}
      ${statCard('Entries this month', s.thisMonthCount)}
      ${statCard('Total logged', formatMoney(s.total), 'warning')}
    </div>

    <div class="filter-row">
      <div class="chips">
        <button type="button" class="chip ${activeCategory === 'all' ? 'active' : ''}" data-cat="all" aria-pressed="${activeCategory === 'all'}">All</button>
        ${CATEGORIES.map(c => `
          <button type="button" class="chip ${activeCategory === c ? 'active' : ''}" data-cat="${escapeAttr(c)}" aria-pressed="${activeCategory === c}">${escapeHtml(c)}</button>
        `).join('')}
      </div>
      <div class="filter-row-right">
        <label class="expense-month-filter"><span>Month</span><select id="exp-month" class="search-input" aria-label="Month">${renderExpenseMonthOptions()}</select></label>
        <input type="search" id="exp-search" class="search-input" aria-label="Search expenses" placeholder="Search vendor, description…" value="${escapeAttr(searchQuery)}" />
      </div>
    </div>

    <div class="table-wrap neu-card desktop-only">
      <table class="data-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Category</th>
            <th>Vendor / Description</th>
            <th class="num">Amount</th>
            <th>Stock receipt</th>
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
  if (!list.length) return renderExpenseEmptyState();
  return list.map(e => `
    <div class="mcase-row" data-id="${e.id}">
      <div class="mcase-head">
        <b class="mcase-doctor">${escapeHtml(e.vendor || e.category)}</b>
        <button class="kebab-btn" data-action="menu" data-id="${e.id}" aria-label="Actions">⋯</button>
      </div>
      <div class="mcase-type">${escapeHtml(e.description && e.description !== 'Null' ? e.description : e.category)}</div>
      <div class="mcase-dates">
        <span>${fmtShort(e.date)}</span>
      </div>
      <div class="mcase-badges">
        <span class="badge badge-neutral">${formatMoney(e.amount)}</span>
        ${e.inventoryMovement ? '<span class="badge badge-success">Stock receipt</span>' : ''}
      </div>
    </div>
  `).join('');
}

// ---------- Wiring ----------
export function wireExpenses() {
  const appRoot = document.getElementById('app');
  document.querySelectorAll('.chip[data-cat]').forEach(chip => {
    chip.addEventListener('click', () => {
      activeCategory = chip.dataset.cat;
      expensesPage = 1;
      document.querySelectorAll('.chip[data-cat]').forEach(c => {
        const selected = c === chip;
        c.classList.toggle('active', selected);
        c.setAttribute('aria-pressed', String(selected));
      });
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

  appRoot?.addEventListener('click', e => {
    if (!e.target.closest('[data-clear-expense-filters]')) return;
    activeCategory = 'all';
    activeMonth = '';
    searchQuery = '';
    expensesPage = 1;
    document.querySelectorAll('.chip[data-cat]').forEach(chip => {
      const selected = chip.dataset.cat === 'all';
      chip.classList.toggle('active', selected);
      chip.setAttribute('aria-pressed', String(selected));
    });
    const month = document.getElementById('exp-month');
    if (month) month.value = '';
    const searchInput = document.getElementById('exp-search');
    if (searchInput) searchInput.value = '';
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

  let pressTimer = null;
  let pressCoordinates = null;
  let suppressRowClickUntil = 0;
  let suppressNativeContextUntil = 0;
  const clearPress = () => {
    if (pressTimer) window.clearTimeout(pressTimer);
    pressTimer = null;
    pressCoordinates = null;
  };
  appRoot.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    const row = e.target.closest('tr.expense-row[data-id], .mcase-row[data-id]');
    if (!row || e.target.closest('button, a, input, select, textarea')) return;
    const exp = allExpenses.find(item => item.id === row.dataset.id);
    if (!exp) return;
    clearPress();
    pressCoordinates = { x: e.clientX, y: e.clientY };
    pressTimer = window.setTimeout(() => {
      pressTimer = null;
      pressCoordinates = null;
      suppressRowClickUntil = Date.now() + 900;
      suppressNativeContextUntil = Date.now() + 1200;
      openActions(exp, { protectBackdropClick: true });
    }, 550);
  });
  appRoot.addEventListener('pointermove', e => {
    if (!pressTimer || e.pointerType !== 'touch' || !pressCoordinates) return;
    if (Math.hypot(e.clientX - pressCoordinates.x, e.clientY - pressCoordinates.y) > 12) clearPress();
  });
  appRoot.addEventListener('pointerup', clearPress);
  appRoot.addEventListener('pointercancel', clearPress);
  appRoot.addEventListener('contextmenu', e => {
    const row = e.target.closest('tr.expense-row[data-id], .mcase-row[data-id]');
    if (!row) return;
    const exp = allExpenses.find(item => item.id === row.dataset.id);
    if (!exp) return;
    e.preventDefault();
    if (Date.now() < suppressNativeContextUntil) return;
    if (pressTimer) {
      clearPress();
      suppressRowClickUntil = Date.now() + 900;
      suppressNativeContextUntil = Date.now() + 1200;
      openActions(exp, { protectBackdropClick: true });
      return;
    }
    openActions(exp, { desktop: true, x: e.clientX, y: e.clientY });
  });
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
    if (row && Date.now() < suppressRowClickUntil) {
      e.preventDefault();
      e.stopPropagation();
      suppressRowClickUntil = 0;
      return;
    }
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
        statCard('This month', formatMoney(s.thisMonth), 'primary'),
        statCard('Entries this month', s.thisMonthCount),
        statCard('Total logged', formatMoney(s.total), 'warning'),
      ].join('');
    }
  }
}

// ---------- Actions menu ----------
function openActions(exp, { desktop = false, x = 12, y = 12, protectBackdropClick = false } = {}) {
  document.getElementById('kebab-menu-root')?.remove();
  const menu = document.createElement('div');
  menu.id = 'kebab-menu-root';
  menu.className = `kebab-menu-root${desktop ? ' expense-context-menu' : ''}`;
  menu.innerHTML = `
    <div class="kebab-backdrop"></div>
    <div class="kebab-sheet">
      <button class="kebab-action" data-action="edit">Edit expense</button>
      ${exp.inventoryMovement
        ? '<button class="kebab-action danger" data-action="delete">Delete expense and reverse stock</button>'
        : '<button class="kebab-action danger" data-action="delete">Delete expense</button>'}
    </div>`;
  document.body.appendChild(menu);
  const close = () => menu.remove();
  const openedAt = Date.now();
  menu.querySelector('.kebab-backdrop').addEventListener('click', () => {
    if (protectBackdropClick && Date.now() - openedAt < 450) return;
    close();
  });
  if (desktop) {
    const sheet = menu.querySelector('.kebab-sheet');
    const rect = sheet.getBoundingClientRect();
    sheet.style.left = `${Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))}px`;
    sheet.style.top = `${Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))}px`;
  }
  menu.querySelector('[data-action="edit"]')?.addEventListener('click', () => { close(); openForm(exp); });
  menu.querySelector('[data-action="delete"]')?.addEventListener('click', async () => {
    close();
    const receipt = exp.inventoryMovement;
    const details = receipt
      ? ` This will reverse ${Number(receipt.quantity_change)} ${receipt.item?.unit || ''} of ${receipt.item?.name || 'inventory stock'} and keep the inventory item and ledger history.`
      : (STOCK_EXPENSE_CATEGORIES.has(exp.category) ? ' This expense is not linked to a stock receipt, so inventory will not change.' : '');
    if (!await showConfirm(`Delete "${exp.vendor || exp.category}" · ${formatMoney(exp.amount)}?${details}`, { title: 'Delete expense?', confirmLabel: 'Delete expense', danger: true })) return;
    const result = receipt
      ? await supabase.rpc('delete_material_purchase_expense', { p_expense_id: exp.id })
      : await supabase.from('expenses').delete().eq('id', exp.id);
    if (result.error) { notify(result.error.message, { type: 'error' }); return; }
    notify(receipt ? 'Expense deleted; receipt quantity reversed in inventory' : 'Expense deleted');
    await refreshAll();
  });
}

// ---------- Form (modal) ----------
function renderForm(exp = null) {
  const isEdit = !!exp;
  const e = exp ?? {
    date: today(), category: '', vendor: '', description: '', amount: '',
    payment_type: 'One time', status: 'Paid', notes: '',
  };
  const eligibleItems = allInventory.filter(isEligiblePurchaseItem);
  const canReceiveStock = !isEdit;
  return `
    <div class="case-modal-backdrop" id="expense-modal">
      <div class="case-modal" role="dialog" aria-modal="true" aria-label="Expense dialog">
        <div class="case-modal-header">
          <div><div class="case-modal-eyebrow">${isEdit ? 'Edit expense' : 'New expense'}</div><h3>${isEdit ? escapeHtml(e.vendor || e.category) : 'Add Expense'}</h3></div>
          <button type="button" class="modal-close" id="exp-close" aria-label="Close expense form"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#close"/></svg></button>
        </div>
        <form id="exp-form">
          <div class="form-section"><div class="form-grid">
            <label class="field"><span>Date</span><input type="date" id="x-date" value="${escapeAttr(e.date ?? '')}" required /></label>
            <label class="field"><span>Amount (₹)</span><input type="number" step="0.01" min="0.01" id="x-amount" value="${escapeAttr(e.amount ?? '')}" required /></label>
            <label class="field"><span>Category</span><select id="x-category" required ${e.inventoryMovement ? 'disabled' : ''}><option value="">— Select —</option>${CATEGORIES.map(c => `<option value="${escapeAttr(c)}" ${e.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}</select>${e.inventoryMovement ? '<small class="field-hint">Category stays fixed so this expense remains linked to its stock receipt.</small>' : ''}</label>
            <label class="field"><span>Vendor</span><input type="text" id="x-vendor" value="${escapeAttr(e.vendor ?? '')}" list="vendor-list" /><datalist id="vendor-list">${[...new Set(allExpenses.map(x => x.vendor).filter(Boolean))].sort().map(v => `<option value="${escapeAttr(v)}"></option>`).join('')}</datalist></label>
            <label class="field field-wide"><span>Description</span><input type="text" id="x-description" value="${escapeAttr(e.description ?? '')}" /></label>
            <label class="field"><span>Payment type</span><select id="x-payment-type">${isEdit && e.payment_type && !PAYMENT_TYPES.includes(e.payment_type) ? `<option value="" disabled selected>Legacy value · ${escapeHtml(e.payment_type)} (kept)</option>` : ''}${PAYMENT_TYPES.map(p => `<option value="${escapeAttr(p)}" ${e.payment_type === p ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('')}</select></label>
            <label class="field"><span>Status</span><select id="x-status"><option value="Paid" ${e.status === 'Paid' ? 'selected' : ''}>Paid</option><option value="Pending" ${e.status === 'Pending' ? 'selected' : ''}>Pending</option></select></label>
            <label class="field field-wide"><span>Notes</span><textarea id="x-notes" rows="2">${escapeHtml(e.notes ?? '')}</textarea></label>
          </div></div>
          ${e.inventoryMovement ? `<div class="form-section"><div class="section-head"><h4>Inventory receipt</h4><span class="badge badge-success">${Number(e.inventoryMovement.quantity_change)} ${escapeHtml(e.inventoryMovement.item?.unit || '')} · ${escapeHtml(e.inventoryMovement.item?.name || 'item')}</span></div><p class="field-hint">Edit the expense details below. The recorded stock quantity stays unchanged; use Inventory adjustments to correct stock.</p></div>` : ''}
          ${canReceiveStock ? `
            <div class="form-section" id="stock-receipt-section" hidden>
              <div class="section-head"><h4>Inventory receipt</h4><span class="field-hint">This saves stock and the expense together.</span></div>
              <p class="field-hint" id="stock-migration-notice" ${inventoryMovementsAvailable ? 'hidden' : ''}>The database receipt workflow is not deployed yet. You can prepare these details, but saving this materials/consumables purchase will stay disabled until deployment.</p>
              <label class="field"><span>Inventory item</span><select id="x-inventory-id"><option value="">＋ Create a new inventory item</option>${eligibleItems.map(item => `<option value="${escapeAttr(item.id)}">${escapeHtml(item.name)} · ${Number(item.quantity)} ${escapeHtml(item.unit || '')} on hand</option>`).join('')}</select></label>
              <div class="form-grid" id="stock-new-item-fields">
                <label class="field field-wide"><span>Item name</span><input type="text" id="x-new-item-name" maxlength="120" /></label>
                <label class="field"><span>Inventory category</span><select id="x-new-item-category">${PURCHASE_INVENTORY_CATEGORIES.map(c => `<option value="${escapeAttr(c)}" ${c === 'Consumables' ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}</select></label>
                <label class="field"><span>Unit</span><select id="x-new-item-unit">${PURCHASE_UNITS.map(u => `<option value="${escapeAttr(u)}">${escapeHtml(u)}</option>`).join('')}</select></label>
                <label class="field"><span>Minimum threshold</span><input type="number" id="x-new-item-min" min="0" max="99999999.99" step="0.01" value="0" /></label>
                <label class="field"><span>Inventory vendor</span><input type="text" id="x-new-item-vendor" maxlength="160" value="${escapeAttr(e.vendor ?? '')}" /></label>
                <label class="field field-wide"><span>Inventory notes</span><textarea id="x-new-item-notes" rows="2"></textarea></label>
              </div>
              <label class="field"><span>Purchase quantity received</span><input type="number" id="x-stock-quantity" min="0.01" max="99999999.99" step="0.01" value="1" required /></label>
              <p class="field-hint" id="stock-selected-item-hint"></p>
            </div>` : (isEdit && STOCK_EXPENSE_CATEGORIES.has(e.category) ? `<div class="form-section"><p class="field-hint">This existing expense is not linked to an inventory receipt. Create a new purchase to add stock; editing this record will not change inventory.</p></div>` : '')}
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
  const form = root.querySelector('#exp-form');
  if (!form) return; // linked stock receipts render a read-only summary
  const dateInput = root.querySelector('#x-date');
  dateInput?.addEventListener('click', () => { if (typeof dateInput.showPicker === 'function') { try { dateInput.showPicker(); } catch {} } });

  const category = root.querySelector('#x-category');
  const paymentType = root.querySelector('#x-payment-type');
  let paymentTypeChanged = false;
  paymentType?.addEventListener('change', () => { paymentTypeChanged = true; });
  const receiptSection = root.querySelector('#stock-receipt-section');
  const migrationNotice = root.querySelector('#stock-migration-notice');
  const saveButton = root.querySelector('#exp-save');
  const inventorySelect = root.querySelector('#x-inventory-id');
  const newItemFields = root.querySelector('#stock-new-item-fields');
  const stockQty = root.querySelector('#x-stock-quantity');
  const setItemFields = () => {
    const creating = !inventorySelect?.value;
    if (newItemFields) newItemFields.hidden = !creating;
    const name = root.querySelector('#x-new-item-name');
    if (name) name.required = creating && STOCK_EXPENSE_CATEGORIES.has(category.value);
    const selected = allInventory.find(item => item.id === inventorySelect?.value);
    const itemVendor = root.querySelector('#x-new-item-vendor');
    if (creating && itemVendor && !itemVendor.value) itemVendor.value = root.querySelector('#x-vendor').value.trim();
    const hint = root.querySelector('#stock-selected-item-hint');
    if (hint) hint.textContent = selected
      ? `${selected.category || 'Inventory'} · Unit: ${selected.unit || 'not set'} · ${Number(selected.quantity)} ${selected.unit || ''} on hand · Min: ${Number(selected.min_quantity || 0)}`
      : 'For a new item, the purchase quantity below becomes its opening stock.';
  };
  const setReceiptVisibility = () => {
    const stockCategory = STOCK_EXPENSE_CATEGORIES.has(category.value);
    if (receiptSection) receiptSection.hidden = !stockCategory;
    if (migrationNotice) migrationNotice.hidden = inventoryMovementsAvailable || !stockCategory;
    if (saveButton) saveButton.disabled = !inventoryMovementsAvailable && stockCategory && !exp;
    if (stockQty) stockQty.required = stockCategory && !exp;
    if (stockCategory) {
      const newCategory = root.querySelector('#x-new-item-category');
      if (newCategory && ['Consumables', 'Materials'].includes(newCategory.value)) newCategory.value = category.value;
    }
    setItemFields();
  };
  category?.addEventListener('change', setReceiptVisibility);
  inventorySelect?.addEventListener('change', setItemFields);
  setReceiptVisibility();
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
      status: root.querySelector('#x-status').value,
      notes: root.querySelector('#x-notes').value.trim() || null,
    };
    if (!exp || paymentTypeChanged) payload.payment_type = paymentType.value;
    let error;
    const isStockPurchase = STOCK_EXPENSE_CATEGORIES.has(payload.category);
    if (exp?.inventoryMovement) {
      const result = await supabase.rpc('update_material_purchase_expense', {
        p_expense_id: exp.id,
        p_expense: payload,
      });
      error = result.error;
    } else if (!exp && isStockPurchase) {
      if (!inventoryMovementsAvailable) {
        error = new Error('Inventory receipts are not available until the database migration is deployed. The expense was not saved.');
      } else {
        try {
          const itemId = inventorySelect.value || null;
          const newItem = itemId ? null : {
            name: root.querySelector('#x-new-item-name').value.trim(),
            category: root.querySelector('#x-new-item-category').value,
            unit: root.querySelector('#x-new-item-unit').value,
            min_quantity: Number(root.querySelector('#x-new-item-min').value),
            vendor: root.querySelector('#x-new-item-vendor').value.trim() || null,
            notes: root.querySelector('#x-new-item-notes').value.trim() || null,
          };
          const args = buildMaterialPurchaseArgs(payload, { inventoryId: itemId, newItem, quantity: Number(stockQty.value) });
          const result = await supabase.rpc('record_material_purchase_with_details', args);
          error = result.error;
        } catch (validationError) {
          error = validationError;
        }
      }
    } else if (exp && isStockPurchase && !exp.inventoryMovement && payload.category !== exp.category) {
      error = new Error('Changing an expense into a materials/consumables category will not receive stock. Create a new purchase receipt instead.');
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
    notify(exp?.inventoryMovement ? 'Expense updated; inventory receipt stays linked' : (!exp && STOCK_EXPENSE_CATEGORIES.has(payload.category) ? 'Purchase recorded and stock received' : (exp ? 'Expense updated' : 'Expense added')));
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
      statCard('This month', formatMoney(s.thisMonth), 'primary'),
      statCard('Entries this month', s.thisMonthCount),
      statCard('Total logged', formatMoney(s.total), 'warning'),
    ].join('');
  }
}