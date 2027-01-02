import { supabase } from '../supabase.js?v=20261212-ui';
import { formatMoney, formatMoneyExact } from '../formatting.js';
import { supportsCaseArchive } from '../db-capabilities.js?v=20261227-money';
import { showAlert, showConfirm, showPrompt } from '../modal-dialogs.js?v=20261212-modal-system-1';
import { loadImage, loadSettings } from '../pdf-helpers.js?v=20261212-ui';
import { pageWindow, renderPagination } from '../list-pagination.js?v=20261212-list-1';

let allInvoices = [];
let paymentSummaries = new Map();
let invoicePage = 1;
let currentItems = [];
let currentTotal = 0;
let currentDoctor = '';
let currentStart = '';
let currentEnd = '';

const today = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const firstOfMonth = () => `${today().slice(0, 7)}-01`;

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
function financialYearStart(date = today()) {
  const [year, month] = date.split('-').map(Number);
  return month >= 4 ? year : year - 1;
}
function financialYearOptions() {
  const current = financialYearStart();
  return Array.from({ length: 6 }, (_, index) => current - index).map(year => ({
    value: String(year), label: `FY ${year}–${String(year + 1).slice(-2)}`,
  }));
}
function financialYearRange(startYear) {
  return { start: `${startYear}-04-01`, end: `${Number(startYear) + 1}-03-31` };
}

// ---------- Data loads ----------
// Billing must offer every active clinic from the doctor directory. Reading the
// names off recent cases hid any doctor whose cases predate the 500-row window.
async function loadDoctors() {
  const { data, error } = await supabase
    .from('doctors')
    .select('name')
    .eq('active', true)
    .order('name');
  if (error) return [];
  return [...new Set((data ?? []).map(d => d.name).filter(Boolean))].sort();
}

async function loadInvoices() {
  const rows = [];
  for (let page = 0; ; page += 1) {
    const { data, error } = await supabase
      .from('invoices')
      .select('*')
      .order('generated_at', { ascending: false })
      .order('id', { ascending: false })
      .range(page * 1000, (page + 1) * 1000 - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  allInvoices = rows;
  paymentSummaries = new Map();
  for (let offset = 0; offset < rows.length; offset += 500) {
    const ids = rows.slice(offset, offset + 500).map(invoice => invoice.id);
    const { data: summaries, error: summaryError } = await supabase.rpc('invoice_payment_summaries', { p_invoice_ids: ids });
    if (summaryError) throw summaryError;
    for (const summary of summaries ?? []) paymentSummaries.set(summary.invoice_id, summary);
  }
  invoicePage = Math.min(invoicePage, Math.max(1, Math.ceil(allInvoices.length / 20)));
}

// ---------- Preview ----------
async function fetchMatches(doctor, start, end, uninvoicedOnly, includeArchived = false) {
  const archiveSupported = !includeArchived && await supportsCaseArchive();
  const rows = [];
  for (let page = 0; ; page += 1) {
    let query = supabase.from('cases')
      .select('*, case_stages(*)')
      .eq('doctor_name', doctor)
      .gte('received_date', start)
      .lte('received_date', end)
      .order('received_date', { ascending: true })
      .order('id', { ascending: true });
    if (uninvoicedOnly) query = query.is('invoice_id', null);
    if (archiveSupported) query = query.is('archived_at', null);
    const { data, error } = await query.range(page * 1000, (page + 1) * 1000 - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) return rows;
  }
}

function buildLineItems(matches) {
  const items = [];
  let total = 0;
  for (const c of matches) {
    for (const s of (c.case_stages ?? [])) {
      items.push({
        case_id: c.id,
        date: c.received_date,
        doctor_name: c.doctor_name,
        patient_name: c.patient_name || 'Patient name pending',
        patient_identifier: c.patient_identifier,
        unit_code: c.unit_code,
        case_type: s.case_type,
        label: s.label,
        unit_price: Number(s.unit_price),
        quantity: Number(s.quantity),
        amount: Number(s.amount),
      });
      total += Number(s.amount);
    }
  }
  return { items, total };
}

// ---------- Render ----------
export async function renderBilling() {
  const [doctors] = await Promise.all([loadDoctors(), loadInvoices()]);

  return `
    <div class="ops-page-heading">
      <div><span class="page-kicker">FINANCE / ACCOUNTS RECEIVABLE</span><h1>Invoices</h1><p>Prepare, review and issue laboratory invoices.</p></div>
      <span class="heading-side-note"><span class="status-dot status-dot-success"></span> Invoice preview</span>
    </div>
    <div class="bill-filters neu-card">
      <div class="bill-filter-grid">
        <label class="field">
          <span>Doctor</span>
          <select id="b-doctor">
            <option value="">— Select doctor —</option>
            ${doctors.map(d => `<option value="${escapeAttr(d)}">${escapeHtml(d)}</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>Financial year</span>
          <select id="b-financial-year"><option value="">Custom received-date range</option>${financialYearOptions().map(fy => `<option value="${fy.value}">${fy.label}</option>`).join('')}</select>
        </label>
        <label class="field">
          <span>From (case received date)</span>
          <input type="date" id="b-start" value="${firstOfMonth()}" />
        </label>
        <label class="field">
          <span>To</span>
          <input type="date" id="b-end" value="${today()}" />
        </label>
        <label class="field field-checkbox">
          <input type="checkbox" id="b-uninvoiced" checked />
          <span>Uninvoiced only</span>
        </label>
      </div>
    </div>

    <div class="bill-preview-card">
      <div class="bill-preview-head">
        <div>
          <h4>Preview</h4>
          <span class="bill-preview-sub" id="b-period">—</span>
        </div>
        <div class="bill-preview-total">
          <span>Total</span>
          <b id="b-total">${formatMoney(0)}</b>
        </div>
      </div>
      <div id="b-preview" class="bill-preview-body" aria-live="polite" aria-busy="false">
        <div class="empty-row">Select a doctor and date range to preview</div>
      </div>

      <div class="bill-payment-preview">
        <div class="bill-payment-label">Payment details</div>
        <div class="bill-payment-grid">
          <div class="bill-payment-bank">
            <div><span>Bank</span><b>Configure in Control Panel</b></div>
            <div><span>Account</span><b>• • • • • • •</b></div>
            <div><span>IFSC</span><b>• • • • • •</b></div>
            <div><span>UPI</span><b>• • • • •</b></div>
          </div>
          <div class="bill-payment-qr">
            <div class="qr-placeholder">QR</div>
            <span>Scan to pay</span>
          </div>
        </div>
      </div>

      <div class="bill-preview-actions">
        <button class="btn-ghost" id="b-statement" disabled>Download case statement</button>
        <button class="btn-ghost" id="b-pdf" disabled>Download PDF</button>
        <button class="btn-primary" id="b-save" disabled>Save Invoice</button>
      </div>
      <p class="auth-msg" id="b-msg"></p>
    </div>

    <div class="bill-history-card">
      <div class="dash-card-head">
        <div>
          <h4>Saved invoices</h4>
          <span class="dash-card-sub">All saved invoices · download anytime</span>
        </div>
      </div>
      <div id="b-history">
        ${renderHistory()}
      </div>
    </div>
  `;
}

function renderHistory() {
  if (!allInvoices.length) {
    return `<div class="empty-row">No invoices yet</div>`;
  }
  const page = pageWindow(allInvoices, invoicePage, 20);
  invoicePage = page.page;
  return `
    <div class="bill-history">
      ${page.items.map(inv => {
        const summary = paymentSummaries.get(inv.id) ?? { display_status: inv.status === 'paid' ? 'legacy_paid' : 'unpaid', outstanding_amount: inv.status === 'paid' ? 0 : Number(inv.total) };
        const statusLabel = ({ legacy_paid: 'Paid · legacy', paid: 'Paid', partially_paid: 'Partially paid', unpaid: 'Unpaid', void: 'Void' })[summary.display_status] || 'Unpaid';
        const badge = summary.display_status === 'paid' || summary.display_status === 'legacy_paid' ? 'success' : summary.display_status === 'void' ? 'neutral' : summary.display_status === 'partially_paid' ? 'info' : 'warning';
        return `
        <div class="bill-history-row" data-id="${escapeAttr(inv.id)}">
          <div class="bill-history-main">
            <div class="bill-history-top">
              <b class="bill-history-num">${escapeHtml(inv.invoice_number ?? '—')}</b>
              <span class="badge badge-${badge}">${statusLabel}</span>
            </div>
            <div class="bill-history-sub">${escapeHtml(inv.doctor_name)} · ${fmtShort(inv.start_date)} – ${fmtShort(inv.end_date)}</div>
            <div class="bill-history-sub">Outstanding ${formatMoneyExact(summary.outstanding_amount)}</div>
          </div>
          <div class="bill-history-right">
            <b>${formatMoneyExact(inv.total)}</b>
            <div class="bill-history-actions">
              <button class="btn-ghost bill-download-button" type="button" data-action="download" data-id="${escapeAttr(inv.id)}">Download PDF</button>
              <button class="kebab-btn" type="button" data-action="menu" data-id="${escapeAttr(inv.id)}" aria-label="More actions for invoice ${escapeAttr(inv.invoice_number ?? '')}">⋯</button>
            </div>
          </div>
        </div>`;
      }).join('')}
    </div>
    ${renderPagination(page, 'invoice-history')}
  `;
}

// ---------- Wiring ----------
export function wireBilling() {
  const doctorSel = document.getElementById('b-doctor');
  const startInput = document.getElementById('b-start');
  const endInput = document.getElementById('b-end');
  const financialYearSelect = document.getElementById('b-financial-year');
  const statementBtn = document.getElementById('b-statement');
  const uninvoicedBox = document.getElementById('b-uninvoiced');
  const previewEl = document.getElementById('b-preview');
  const totalEl = document.getElementById('b-total');
  const periodEl = document.getElementById('b-period');
  const pdfBtn = document.getElementById('b-pdf');
  const saveBtn = document.getElementById('b-save');
  const msg = document.getElementById('b-msg');

  if (!doctorSel) return;

  let refreshTimer = null;
  let refreshSequence = 0;

  async function refresh() {
    const sequence = ++refreshSequence;
    const doctor = doctorSel.value;
    const start = startInput.value;
    const end = endInput.value;

    currentDoctor = doctor;
    currentStart = start;
    currentEnd = end;

    msg.textContent = '';
    msg.className = 'auth-msg';
    if (!doctor || !start || !end) {
      previewEl.setAttribute('aria-busy', 'false');
      previewEl.innerHTML = '<div class="empty-row">Select a doctor and date range to preview</div>';
      totalEl.textContent = formatMoney(0);
      periodEl.textContent = '—';
      statementBtn.disabled = true;
      pdfBtn.disabled = true;
      saveBtn.disabled = true;
      currentItems = [];
      currentTotal = 0;
      return;
    }
    if (start > end) {
      previewEl.setAttribute('aria-busy', 'false');
      previewEl.innerHTML = '<div class="empty-row error">Choose a From date on or before the To date.</div>';
      periodEl.textContent = 'Invalid date range';
      statementBtn.disabled = true;
      pdfBtn.disabled = true;
      saveBtn.disabled = true;
      currentItems = [];
      currentTotal = 0;
      return;
    }

    statementBtn.disabled = true;
    previewEl.setAttribute('aria-busy', 'true');
    previewEl.innerHTML = '<div class="empty-row">Loading…</div>';

    try {
      const matches = await fetchMatches(doctor, start, end, uninvoicedBox.checked);
      if (sequence !== refreshSequence) return;
      previewEl.setAttribute('aria-busy', 'false');
      const { items, total } = buildLineItems(matches);
      statementBtn.disabled = false;

      currentItems = items;
      currentTotal = total;
      periodEl.textContent = `${fmtLong(start)} – ${fmtLong(end)}`;

      if (!items.length) {
        previewEl.innerHTML = '<div class="empty-row">No matching cases in this range</div>';
        totalEl.textContent = formatMoney(0);
        pdfBtn.disabled = true;
        saveBtn.disabled = true;
        return;
      }

      const selectedCaseCount = new Set(items.map(item => item.case_id)).size;
      previewEl.innerHTML = `
        ${selectedCaseCount > 100 ? '<p class="auth-msg error">Select a smaller date range: one atomic operation can create at most 100 case invoices.</p>' : ''}
        <table class="bill-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Description</th>
              <th class="num">Qty</th>
              <th class="num">Rate</th>
              <th class="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${items.map(it => `
              <tr>
                <td>${fmtShort(it.date)}</td>
                <td>
                  <b>${escapeHtml(it.case_type)}</b>
                  <span class="bill-label">${escapeHtml([it.patient_name, it.patient_identifier ? `Patient ID ${it.patient_identifier}` : '', it.unit_code ? `Unit ${it.unit_code}` : ''].filter(Boolean).join(' · '))}</span>
                  ${it.label ? `<span class="bill-label">${escapeHtml(it.label)}</span>` : ''}
                </td>
                <td class="num">${it.quantity}</td>
                <td class="num">${formatMoney(it.unit_price)}</td>
                <td class="num">${formatMoney(it.amount)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
      totalEl.textContent = formatMoney(total);
      pdfBtn.disabled = false;
      saveBtn.disabled = selectedCaseCount > 100;
    } catch (err) {
      if (sequence !== refreshSequence) return;
      previewEl.setAttribute('aria-busy', 'false');
      previewEl.innerHTML = `<div class="empty-row error">${escapeHtml(err.message)}</div>`;
      statementBtn.disabled = true;
      pdfBtn.disabled = true;
      saveBtn.disabled = true;
    }
  }

  doctorSel.addEventListener('change', refresh);
  const onCustomDateChange = () => { financialYearSelect.value = ''; refresh(); };
  startInput.addEventListener('change', onCustomDateChange);
  endInput.addEventListener('change', onCustomDateChange);
  financialYearSelect.addEventListener('change', () => {
    if (financialYearSelect.value) {
      const range = financialYearRange(financialYearSelect.value);
      startInput.value = range.start;
      endInput.value = range.end;
    }
    refresh();
  });
  uninvoicedBox.addEventListener('change', refresh);

  [startInput, endInput].forEach(inp => {
    inp.addEventListener('click', () => {
      if (typeof inp.showPicker === 'function') { try { inp.showPicker(); } catch {} }
    });
  });

  // Download a separate all-status case statement; dates always mean case received date.
  statementBtn.addEventListener('click', async () => {
    if (!currentDoctor || !currentStart || !currentEnd || currentStart > currentEnd) return;
    statementBtn.disabled = true;
    const label = statementBtn.textContent;
    statementBtn.textContent = 'Preparing statement…';
    try {
      const allMatches = await fetchMatches(currentDoctor, currentStart, currentEnd, false, true);
      await buildCaseStatementPDF({ doctor: currentDoctor, start: currentStart, end: currentEnd, cases: allMatches, financialYear: financialYearSelect.value });
      msg.textContent = 'Case statement downloaded. It includes invoiced and uninvoiced cases in the selected received-date period.';
      msg.className = 'auth-msg ok';
    } catch (error) {
      await showAlert(error.message || 'Could not prepare the case statement.', { title: 'Statement download failed' });
    } finally {
      statementBtn.disabled = false;
      statementBtn.textContent = label;
    }
  });

  // Download PDF (preview only, no DB write)
  pdfBtn.addEventListener('click', async () => {
    if (!currentItems.length) return;
    try {
      const doc = await buildPDF({
        doctor: currentDoctor,
        start: currentStart,
        end: currentEnd,
        items: currentItems,
        total: currentTotal,
        invoiceNumber: 'DRAFT',
      });
      doc.save(`carnix-draft-${currentDoctor.replace(/\s+/g, '_')}.pdf`);
    } catch (err) {
      msg.textContent = err.message ?? String(err);
      msg.className = 'auth-msg error';
    }
  });

  // Save as invoice
  saveBtn.addEventListener('click', async () => {
    if (!currentItems.length) return;
    const selectedCaseCount = new Set(currentItems.map(item => item.case_id)).size;
    if (!await showConfirm(`Create ${selectedCaseCount} individual doctor-addressed invoice${selectedCaseCount === 1 ? '' : 's'} for ${currentDoctor}?\n\n${currentItems.length} line items · ${formatMoney(currentTotal)} total`, { title: 'Create case invoices?', confirmLabel: 'Create invoices' })) return;

    msg.textContent = ''; msg.className = 'auth-msg';
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';

    try {
      const caseIds = [...new Set(currentItems.map(item => item.case_id))];
      const { data: saved, error } = await supabase.rpc('create_case_invoices_atomic', {
        p_doctor_name: currentDoctor,
        p_start_date: currentStart,
        p_end_date: currentEnd,
        p_case_ids: caseIds,
      });
      if (error) throw error;
      const invoices = saved?.invoices || [];
      if (!invoices.length || invoices.some(invoice => !invoice?.invoice_number)) throw new Error('The invoice response was incomplete. Refresh invoice history before retrying.');

      msg.textContent = `${invoices.length} individual invoice${invoices.length === 1 ? '' : 's'} saved for ${formatMoney(saved.total)}. Download each from invoice history.`;
      msg.className = 'auth-msg ok';

      try {
        await loadInvoices();
        invoicePage = 1;
        document.getElementById('b-history').innerHTML = renderHistory();
        refresh();
      } catch {
        msg.textContent = `${invoices.length} invoice${invoices.length === 1 ? '' : 's'} were saved, but history could not refresh. Use Refresh or reload the page; do not create them again.`;
      }
    } catch (err) {
      msg.textContent = err.message ?? String(err);
      msg.className = 'auth-msg error';
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Invoice';
    }
  });

  // Saved invoice downloads, history pagination, and remaining invoice actions.
  document.getElementById('b-history')?.addEventListener('click', async (e) => {
    const pageButton = e.target.closest('button[data-list-page="invoice-history"]');
    if (pageButton) {
      invoicePage = Number(pageButton.dataset.page);
      document.getElementById('b-history').innerHTML = renderHistory();
      return;
    }
    const actionButton = e.target.closest('button[data-action]');
    if (!actionButton) return;
    e.stopPropagation();
    const inv = allInvoices.find(i => i.id === actionButton.dataset.id);
    if (!inv) return;
    if (actionButton.dataset.action === 'menu') {
      openInvoiceMenu(inv, actionButton);
      return;
    }
    if (actionButton.dataset.action === 'download') {
      actionButton.disabled = true;
      try {
        await downloadInvoicePdf(inv);
      } catch (err) {
        await showAlert(err.message ?? String(err), { title: 'Could not download invoice' });
      } finally {
        if (actionButton.isConnected) actionButton.disabled = false;
      }
    }
  });
}

// ---------- Invoice actions menu ----------
async function downloadInvoicePdf(inv) {
  const { data: items, error } = await supabase
    .from('invoice_items').select('*, cases(patient_name,patient_identifier,unit_code,received_date)').eq('invoice_id', inv.id);
  if (error) throw error;
  if (!items?.length) {
    await showAlert('No items found', { title: 'Invoice items' });
    return;
  }
  const summary = paymentSummaries.get(inv.id) ?? { paid_amount: 0, outstanding_amount: Number(inv.total), display_status: inv.status === 'paid' ? 'legacy_paid' : 'unpaid' };
  const doc = await buildPDF({
    doctor: inv.doctor_name,
    start: inv.start_date,
    end: inv.end_date,
    paidAmount: Number(summary.paid_amount ?? 0),
    outstandingAmount: Number(summary.outstanding_amount ?? inv.total),
    invoiceStatus: inv.status,
    voidReason: inv.void_reason,
    items: items.map(item => ({
      date: item.cases?.received_date || null,
      patient_name: item.cases?.patient_name || 'Patient name pending',
      patient_identifier: item.cases?.patient_identifier || '',
      unit_code: item.cases?.unit_code || '',
      case_type: item.description,
      label: '',
      unit_price: Number(item.unit_price),
      quantity: Number(item.quantity),
      amount: Number(item.amount),
    })),
    total: Number(inv.total),
    invoiceNumber: inv.invoice_number ?? 'DRAFT',
  });
  doc.save(`${inv.invoice_number ?? 'invoice'}.pdf`);
}

function openInvoiceMenu(inv, anchorEl) {
  document.getElementById('inv-menu')?.remove();
  const summary = paymentSummaries.get(inv.id) ?? { display_status: inv.status === 'paid' ? 'legacy_paid' : 'unpaid', outstanding_amount: Number(inv.total), payment_count: 0 };
  const menu = document.createElement('div');
  menu.id = 'inv-menu';
  menu.className = 'kebab-menu-root invoice-kebab-menu-root';
  menu.innerHTML = `
    <div class="kebab-backdrop"></div>
    <div class="kebab-sheet" role="menu" aria-label="Invoice actions">
      <button class="kebab-action" data-action="pdf">Download PDF</button>
      <button class="kebab-action" data-action="payments">Payment history</button>
      ${summary.outstanding_amount > 0 && summary.display_status !== 'legacy_paid' && inv.status !== 'void' ? '<button class="kebab-action" data-action="record">Record payment</button>' : ''}
      ${inv.status !== 'void' ? '<button class="kebab-action" data-action="share">Create or replace share link</button><button class="kebab-action" data-action="revoke">Revoke share link</button>' : ''}
      ${inv.status !== 'void' && summary.payment_count === 0 && summary.display_status !== 'legacy_paid' ? '<button class="kebab-action danger" data-action="void">Void invoice</button>' : ''}
    </div>`;
  document.body.appendChild(menu);
  const sheet = menu.querySelector('.kebab-sheet');
  const anchor = anchorEl?.getBoundingClientRect();
  const gap = 8;
  const margin = 12;
  const sheetWidth = Math.min(280, window.innerWidth - margin * 2);
  sheet.style.width = `${sheetWidth}px`;
  const sheetHeight = sheet.getBoundingClientRect().height;
  let left = anchor ? anchor.right - sheetWidth : window.innerWidth - sheetWidth - margin;
  left = Math.max(margin, Math.min(left, window.innerWidth - sheetWidth - margin));
  let top = anchor ? anchor.bottom + gap : margin;
  if (top + sheetHeight > window.innerHeight - margin) {
    top = anchor ? Math.max(margin, anchor.top - sheetHeight - gap) : margin;
  }
  sheet.style.left = `${left}px`;
  sheet.style.top = `${top}px`;
  const close = () => menu.remove();
  menu.querySelector('.kebab-backdrop').addEventListener('click', close);
  menu.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', async () => {
    const action = button.dataset.action;
    close();
    try {
      if (action === 'pdf') await downloadInvoicePdf(inv);
      else if (action === 'payments') await showPaymentHistory(inv);
      else if (action === 'record') await openRecordPaymentDialog(inv);
      else if (action === 'share') await createShareLink(inv);
      else if (action === 'revoke') await revokeShareLink(inv);
      else if (action === 'void') await voidInvoice(inv);
    } catch (error) {
      await showAlert(error.message ?? String(error), { title: 'Invoice action failed' });
    }
  }));
}

async function refreshInvoiceHistory() {
  await loadInvoices();
  invoicePage = 1;
  const history = document.getElementById('b-history');
  if (history) history.innerHTML = renderHistory();
}

function openFormDialog({ title, description, fields, submitLabel, onSubmit }) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'app-native-dialog invoice-action-dialog';
    dialog.innerHTML = `<form method="dialog" class="invoice-action-form"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p><div class="invoice-action-fields">${fields}</div><div class="app-dialog-actions"><button type="button" class="btn-ghost" data-cancel>Cancel</button><button type="submit" class="btn-primary">${escapeHtml(submitLabel)}</button></div></form>`;
    const form = dialog.querySelector('form');
    dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        await onSubmit(new FormData(form));
        dialog.dataset.confirmed = 'true';
        dialog.close();
      } catch (error) {
        submit.disabled = false;
        await showAlert(error.message ?? String(error), { title: 'Could not save' });
      }
    });
    dialog.addEventListener('close', () => { const saved = dialog.dataset.confirmed === 'true'; dialog.remove(); resolve(saved); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('input,select,textarea,button')?.focus();
  });
}

async function openRecordPaymentDialog(inv) {
  const summary = paymentSummaries.get(inv.id) ?? { outstanding_amount: Number(inv.total) };
  const requestKey = crypto.randomUUID();
  const saved = await openFormDialog({
    title: `Record payment · ${inv.invoice_number}`,
    description: `Outstanding balance: ${formatMoney(summary.outstanding_amount)}. Record only funds already received/verified. Entries are immutable; use a refund event to correct them.`,
    submitLabel: 'Save payment',
    fields: `<label class="field"><span>Amount (INR)</span><input name="amount" type="number" min="0.01" max="${Number(summary.outstanding_amount)}" step="0.01" value="${Number(summary.outstanding_amount)}" required /></label>
      <label class="field"><span>Method</span><select name="method" required><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option></select></label>
      <label class="field"><span>Transaction / receipt reference (optional)</span><input name="reference" maxlength="160" autocomplete="off" /></label>
      <label class="field"><span>Note (optional)</span><textarea name="notes" maxlength="1000" rows="2"></textarea></label>`,
    onSubmit: async form => {
      const { error } = await supabase.rpc('record_manual_payment', {
        p_invoice_id: inv.id,
        p_amount: Number(form.get('amount')),
        p_method: form.get('method'),
        p_request_key: requestKey,
        p_reference: form.get('reference') || null,
        p_notes: form.get('notes') || null,
      });
      if (error) throw error;
      await refreshInvoiceHistory();
      // Financial Reports caches the ledger briefly; tell it the money changed.
      window.dispatchEvent(new Event('carnix:data-changed'));
    },
  });
  if (saved) await showAlert('The payment was recorded in the immutable invoice ledger.', { title: 'Payment saved' });
}

async function showPaymentHistory(inv) {
  const { data, error } = await supabase.from('payments')
    .select('id,amount,entry_type,method,status,provider_reference,notes,created_at,reverses_payment_id')
    .eq('invoice_id', inv.id).order('created_at', { ascending: false });
  if (error) throw error;
  const refundedByPayment = new Map();
  for (const event of data ?? []) if (event.entry_type === 'refund' && event.reverses_payment_id) {
    refundedByPayment.set(event.reverses_payment_id, (refundedByPayment.get(event.reverses_payment_id) || 0) + Number(event.amount));
  }
  const rows = (data ?? []).map(payment => {
    const refundable = Number((Number(payment.amount) - (refundedByPayment.get(payment.id) || 0)).toFixed(2));
    return `<tr><td>${new Date(payment.created_at).toLocaleString('en-IN')}</td><td>${payment.entry_type === 'refund' ? 'Refund' : payment.status === 'confirmed' ? 'Payment' : escapeHtml(payment.status)}</td><td>${escapeHtml(payment.method.replaceAll('_', ' '))}</td><td>${formatMoney(payment.amount)}</td><td>${escapeHtml(payment.provider_reference || payment.notes || '—')}</td><td>${payment.entry_type === 'payment' && payment.status === 'confirmed' && payment.method !== 'gateway' && refundable > 0 ? `<button class="btn-ghost" data-refund="${escapeAttr(payment.id)}" data-amount="${refundable}">Refund</button>` : ''}</td></tr>`;
  }).join('');
  const dialog = document.createElement('dialog');
  dialog.className = 'app-native-dialog invoice-history-dialog';
  dialog.innerHTML = `<section><h2>Payment history · ${escapeHtml(inv.invoice_number)}</h2><p>Events are append-only. Refunds create separate ledger records.</p><div class="invoice-payment-table-wrap"><table><thead><tr><th>Date</th><th>Event</th><th>Method</th><th>Amount</th><th>Reference / note</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="6">${inv.status === 'paid' ? 'Legacy paid status; no payment method or event history has been recorded.' : 'No payment events recorded.'}</td></tr>`}</tbody></table></div><div class="app-dialog-actions"><button class="btn-primary" data-close>Close</button></div></section>`;
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.querySelectorAll('[data-refund]').forEach(button => button.addEventListener('click', async () => {
    const originalId = button.dataset.refund;
    const max = Number(button.dataset.amount);
    const refund = await openFormDialog({
      title: 'Record refund', description: `Original payment amount: ${formatMoney(max)}. Enter the amount returned and a reason.`, submitLabel: 'Record refund',
      fields: `<label class="field"><span>Refund amount (INR)</span><input name="amount" type="number" min="0.01" max="${max}" step="0.01" value="${max}" required /></label><label class="field"><span>Reason</span><textarea name="reason" maxlength="1000" required rows="3"></textarea></label>`,
      onSubmit: async form => {
        const { error: refundError } = await supabase.rpc('reverse_manual_payment', { p_payment_id: originalId, p_amount: Number(form.get('amount')), p_request_key: crypto.randomUUID(), p_reason: form.get('reason') });
        if (refundError) throw refundError;
        await refreshInvoiceHistory();
      },
    });
    if (refund) { dialog.close(); await showPaymentHistory(inv); }
  }));
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

async function createShareLink(inv) {
  const expiryInput = await showPrompt('Choose how long the link should work. Enter 1–365 days, or 0 for no expiry.', { title: 'Share invoice', confirmLabel: 'Create link', placeholder: '90', defaultValue: '90' });
  if (expiryInput === null) return;
  const days = Number(expiryInput);
  if (!Number.isInteger(days) || days < 0 || days > 365) throw new Error('Enter a whole number from 0 to 365.');
  const expiresAt = days === 0 ? null : new Date(Date.now() + days * 86400000).toISOString();
  const { data: token, error } = await supabase.rpc('create_invoice_public_link', { p_invoice_id: inv.id, p_expires_at: expiresAt });
  if (error) throw error;
  const link = `${location.origin}/invoice#${token}`;
  try {
    await navigator.clipboard.writeText(link);
    await showAlert('A new private link was copied. Creating a new link revoked any earlier link for this invoice.', { title: 'Invoice link ready' });
  } catch {
    await showAlert(`Copy this private link and send it only to the invoice recipient:\n\n${link}`, { title: 'Invoice link ready' });
  }
}

async function revokeShareLink(inv) {
  if (!await showConfirm(`Revoke the active public link for ${inv.invoice_number}? Recipients will no longer be able to open it.`, { title: 'Revoke invoice link', confirmLabel: 'Revoke link', danger: true })) return;
  const { data, error } = await supabase.rpc('revoke_invoice_public_link', { p_invoice_id: inv.id });
  if (error) throw error;
  await showAlert(data ? 'The invoice link has been revoked.' : 'There was no active invoice link to revoke.', { title: 'Share link' });
}

async function voidInvoice(inv) {
  const reason = await showPrompt(`This preserves the invoice in history and unlocks its cases for a corrected invoice. A voided invoice with any payment event cannot be voided. Reason for ${inv.invoice_number}:`, { title: 'Void invoice', confirmLabel: 'Continue', placeholder: 'Reason for cancellation' });
  if (reason === null) return;
  if (!reason.trim()) throw new Error('A reason is required to void an invoice.');
  if (!await showConfirm(`Void ${inv.invoice_number}? This cannot be undone.`, { title: 'Confirm void', confirmLabel: 'Void invoice', danger: true })) return;
  const { error } = await supabase.rpc('void_invoice', { p_invoice_id: inv.id, p_reason: reason.trim() });
  if (error) throw error;
  await refreshInvoiceHistory();
}
// ---------- PDF ----------
const PDF_CURRENCY_FONT_FILE = 'NotoSansDevanagari-Latin.ttf';
const PDF_CURRENCY_FONT_FAMILY = 'NotoSansDevanagari';
const formatPdfMoney = (value, supportsRupee) => supportsRupee
  ? formatMoney(value)
  : formatMoney(value).replace(/^₹/, 'Rs. ');

async function registerPdfCurrencyFont(doc) {
  try {
    const response = await fetch('/assets/fonts/noto-sans-devanagari-latin.ttf');
    if (!response.ok) throw new Error(`Font request failed (${response.status})`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    doc.addFileToVFS(PDF_CURRENCY_FONT_FILE, btoa(binary));
    doc.addFont(PDF_CURRENCY_FONT_FILE, PDF_CURRENCY_FONT_FAMILY, 'normal');
    doc.addFont(PDF_CURRENCY_FONT_FILE, PDF_CURRENCY_FONT_FAMILY, 'bold');
    return true;
  } catch (error) {
    console.warn('Invoice PDF rupee font unavailable; using an ASCII currency fallback.', error);
    return false;
  }
}

function caseInvoiceStatus(caseRow) {
  if (!caseRow.invoice_id) return 'Not invoiced';
  const invoice = allInvoices.find(item => item.id === caseRow.invoice_id);
  if (!invoice) return 'Invoiced';
  if (invoice.status === 'void') return 'Void';
  const status = paymentSummaries.get(invoice.id)?.display_status;
  return ({ paid: 'Paid', legacy_paid: 'Paid · legacy', partially_paid: 'Partially paid', unpaid: 'Unpaid', void: 'Void' })[status] || (invoice.status === 'paid' ? 'Paid · legacy' : 'Unpaid');
}

async function buildCaseStatementPDF({ doctor, start, end, cases, financialYear = '' }) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pdfSupportsRupee = await registerPdfCurrencyFont(doc);
  const width = doc.internal.pageSize.getWidth();
  const margin = 16;
  let headerBottom = 29;
  try {
    const logo = await loadImage('/assets/icons/carnix-logo-dark.png');
    const height = 12;
    doc.addImage(logo.dataUrl, 'PNG', margin, margin, (logo.width / logo.height) * height, height);
    headerBottom = margin + height + 4;
  } catch {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor(31, 58, 147);
    doc.text('CARNIX SMILE STUDIO', margin, 23);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(0);
  doc.text('CASE STATEMENT', width - margin, 22, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(doctor, margin, headerBottom + 8);
  doc.setFontSize(9);
  doc.text(`${fmtLong(start)} – ${fmtLong(end)} · Case received date`, margin, headerBottom + 14);
  const fyLabel = financialYear ? `FY ${financialYear}–${String(Number(financialYear) + 1).slice(-2)}` : 'Custom period';
  doc.setTextColor(90);
  doc.text(fyLabel, width - margin, headerBottom + 14, { align: 'right' });

  const sorted = [...cases].sort((a, b) => String(a.received_date || '').localeCompare(String(b.received_date || '')) || String(a.id).localeCompare(String(b.id)));
  const groups = new Map();
  for (const item of sorted) {
    const key = (item.received_date || '0000-00-00').slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const body = [];
  let total = 0;
  for (const [month, monthCases] of groups) {
    let monthTotal = 0;
    for (const item of monthCases) {
      const amount = (item.case_stages || []).reduce((sum, stage) => sum + Number(stage.amount || 0), 0);
      monthTotal += amount;
      total += amount;
      const types = [...new Set((item.case_stages || []).map(stage => stage.label || stage.case_type).filter(Boolean))].join(', ') || 'Case';
      body.push([fmtShort(item.received_date), item.patient_identifier || '—', types, item.status || '—', caseInvoiceStatus(item), formatPdfMoney(amount, pdfSupportsRupee)]);
    }
    const monthLabel = month === '0000-00' ? 'Undated cases' : new Date(`${month}-01T12:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    body.push([{ content: `${monthLabel} subtotal · ${monthCases.length} case${monthCases.length === 1 ? '' : 's'}`, colSpan: 5, styles: { fontStyle: 'bold', fillColor: [239, 243, 250] } }, { content: formatPdfMoney(monthTotal, pdfSupportsRupee), styles: { fontStyle: 'bold', halign: 'right', fillColor: [239, 243, 250] } }]);
  }
  body.push([{ content: financialYear ? `${fyLabel} total` : 'Period total', colSpan: 5, styles: { fontStyle: 'bold', fillColor: [220, 230, 247] } }, { content: formatPdfMoney(total, pdfSupportsRupee), styles: { fontStyle: 'bold', halign: 'right', fillColor: [220, 230, 247] } }]);
  doc.autoTable({
    startY: headerBottom + 21,
    head: [['Received', 'Patient ID', 'Case / stages', 'Case status', 'Invoice status', 'Cost']],
    body,
    margin: { left: margin, right: margin, bottom: 16 },
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 2.2, overflow: 'linebreak' },
    headStyles: { fillColor: [31, 58, 147], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 21 }, 1: { cellWidth: 24 }, 2: { cellWidth: 'auto' },
      3: { cellWidth: 24 }, 4: { cellWidth: 28 },
      5: { cellWidth: 23, halign: 'right', ...(pdfSupportsRupee ? { font: PDF_CURRENCY_FONT_FAMILY } : {}) },
    },
  });
  const pageCount = doc.internal.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(110);
    doc.text(`Page ${page} of ${pageCount}`, width - margin, doc.internal.pageSize.getHeight() - 7, { align: 'right' });
  }
  const safeDoctor = doctor.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '') || 'doctor';
  doc.save(`case-statement-${safeDoctor}-${start}-to-${end}.pdf`);
}

async function buildPDF({ doctor, start, end, items, total, invoiceNumber, paidAmount = 0, outstandingAmount = total, invoiceStatus = 'unpaid', voidReason = '' }) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pdfSupportsRupee = await registerPdfCurrencyFont(doc);
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 18;

  // ---- Header: logo (falls back to text if missing) ----
  let headerBottomY = M + 12;
  try {
    const logo = await loadImage('/assets/icons/carnix-logo-dark.png');
    const logoHeight = 14;
    const logoWidth = (logo.width / logo.height) * logoHeight;
    doc.addImage(logo.dataUrl, 'PNG', M, M, logoWidth, logoHeight);
    headerBottomY = M + logoHeight + 4;
  } catch (e) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.setTextColor(31, 58, 147);
    doc.text('CARNIX SMILE STUDIO', M, M + 6);
    headerBottomY = M + 12;
  }

  // ---- Invoice label ----
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(0);
  doc.text('INVOICE', W - M, M + 6, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(120);
  doc.text(invoiceNumber, W - M, M + 12, { align: 'right' });
  if (invoiceStatus === 'void') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(165, 38, 50);
    doc.text('VOIDED', W - M, M + 18, { align: 'right' });
    if (voidReason) doc.text(`Reason: ${String(voidReason).slice(0, 75)}`, W - M, M + 23, { align: 'right' });
  }

  // ---- Bill to / period ----
  let y = Math.max(headerBottomY, M + 20) + 8;
  doc.setTextColor(120);
  doc.setFontSize(8);
  doc.text('BILL TO', M, y);
  doc.text('PERIOD', W - M, y, { align: 'right' });

  doc.setTextColor(0);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(doctor, M, y + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`${fmtLong(start)} – ${fmtLong(end)}`, W - M, y + 6, { align: 'right' });

  // ---- Line items table ----
  doc.autoTable({
    startY: y + 16,
    head: [['Received', 'Patient · Patient ID · Unit · Work', 'Qty', 'Rate', 'Amount']],
    body: items.map(it => [
      it.date ? fmtShort(it.date) : '—',
      [it.patient_name, it.patient_identifier ? `Patient ID ${it.patient_identifier}` : '', it.unit_code ? `Unit ${it.unit_code}` : '', it.label ? `${it.case_type} (${it.label})` : it.case_type].filter(Boolean).join(' · '),
      String(it.quantity),
      formatPdfMoney(it.unit_price, pdfSupportsRupee),
      formatPdfMoney(it.amount, pdfSupportsRupee),
    ]),
    foot: [['', '', '', 'Total', formatPdfMoney(total, pdfSupportsRupee)]],
    margin: { left: M, right: M },
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 3 },
    headStyles: { fillColor: [31, 58, 147], textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [240, 242, 248], textColor: 0, fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 'auto', overflow: 'linebreak' },
      2: { cellWidth: 12, halign: 'right' },
      3: { cellWidth: 26, halign: 'right', ...(pdfSupportsRupee ? { font: PDF_CURRENCY_FONT_FAMILY } : {}) },
      4: { cellWidth: 28, halign: 'right', ...(pdfSupportsRupee ? { font: PDF_CURRENCY_FONT_FAMILY } : {}) },
    },
  });

  // ---- Payment section ----
  const s = await loadSettings();
  let payY = doc.lastAutoTable.finalY + 9;
  if (payY > H - 72) {
    doc.addPage();
    payY = M + 8;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(55);
  doc.text(`Payments recorded: ${formatPdfMoney(paidAmount, pdfSupportsRupee)}`, M, payY);
  doc.text(`Outstanding: ${formatPdfMoney(outstandingAmount, pdfSupportsRupee)}`, W - M, payY, { align: 'right' });
  payY += 8;
  doc.setDrawColor(230);
  doc.setLineWidth(0.3);
  doc.line(M, payY, W - M, payY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(0);
  doc.text('PAYMENT DETAILS', M, payY + 8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(60);

  let leftY = payY + 14;
  const leftX = M;
  const lineGap = 5;

  doc.text(`Bank: ${s.bank.name}`, leftX, leftY);            leftY += lineGap;
  doc.text(`A/c Name: ${s.bank.accountName}`, leftX, leftY); leftY += lineGap;
  doc.text(`A/c No: ${s.bank.accountNumber}`, leftX, leftY); leftY += lineGap;
  doc.text(`IFSC: ${s.bank.ifsc}`, leftX, leftY);            leftY += lineGap;
  doc.text(`Branch: ${s.bank.branch}`, leftX, leftY);        leftY += lineGap + 2;

  doc.setTextColor(120);
  doc.setFontSize(8);
  doc.text(`UPI: ${s.upi.id}`, leftX, leftY);                leftY += lineGap;
  doc.text(`Ph: ${s.contact.phone}`, leftX, leftY);          leftY += lineGap;
  doc.text(`Email: ${s.contact.email}`, leftX, leftY);

  // QR
  const qrSize = 30;
  const qrX = W - M - qrSize;
  const qrY = payY + 14;

  try {
    const qr = await loadImage(s.upi.qrUrl);
    doc.addImage(qr.dataUrl, 'PNG', qrX, qrY, qrSize, qrSize);
    doc.setFontSize(7);
    doc.setTextColor(120);
    doc.text('Scan to pay via UPI', qrX + qrSize / 2, qrY + qrSize + 4, { align: 'center' });
  } catch (e) {
    doc.setDrawColor(200);
    doc.setLineWidth(0.3);
    doc.roundedRect(qrX, qrY, qrSize, qrSize, 2, 2);
    doc.setFontSize(7);
    doc.setTextColor(160);
    doc.text('QR', qrX + qrSize / 2, qrY + qrSize / 2 + 1, { align: 'center' });
    doc.text('Scan to pay via UPI', qrX + qrSize / 2, qrY + qrSize + 4, { align: 'center' });
  }

  // ---- Footer ----
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.setTextColor(140);
  doc.text('Thank you for your business.', M, H - 12);

  return doc;
}