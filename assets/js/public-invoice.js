const root = document.getElementById('public-invoice-root');
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const date = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
const setState = (title, message, error = false) => {
  root.setAttribute('aria-busy', 'false');
  root.innerHTML = `<div class="public-state"><h1 class="${error ? 'error-title' : ''}">${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></div>`;
};

async function createPublicPdf(invoice) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let rupeeFont = false;
  try {
    const response = await fetch('/assets/fonts/noto-sans-devanagari-latin.ttf');
    if (!response.ok) throw new Error('font unavailable');
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    doc.addFileToVFS('NotoSansDevanagari-Latin.ttf', btoa(binary));
    doc.addFont('NotoSansDevanagari-Latin.ttf', 'NotoSansDevanagari', 'normal');
    doc.addFont('NotoSansDevanagari-Latin.ttf', 'NotoSansDevanagari', 'bold');
    rupeeFont = true;
  } catch {}
  const pdfMoney = value => rupeeFont ? money.format(Number(value)) : money.format(Number(value)).replace(/^₹/, 'Rs. ');
  const W = doc.internal.pageSize.getWidth();
  const M = 18;
  doc.setFont(rupeeFont ? 'NotoSansDevanagari' : 'helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(25, 54, 126);
  doc.text(invoice.lab?.lab_name || 'Creation Lab', M, 22);
  doc.setFontSize(15);
  doc.setTextColor(30);
  doc.text('INVOICE', W - M, 18, { align: 'right' });
  doc.setFont(rupeeFont ? 'NotoSansDevanagari' : 'helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(invoice.invoice_number, W - M, 24, { align: 'right' });
  doc.text('BILL TO', M, 42);
  doc.text('PERIOD', W - M, 42, { align: 'right' });
  doc.setFont(rupeeFont ? 'NotoSansDevanagari' : 'helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(25);
  doc.text(invoice.doctor_name, M, 49);
  doc.setFont(rupeeFont ? 'NotoSansDevanagari' : 'helvetica', 'normal');
  doc.text(`${date(invoice.start_date)} – ${date(invoice.end_date)}`, W - M, 49, { align: 'right' });
  doc.autoTable({
    startY: 60,
    head: [['Description', 'Qty', 'Rate', 'Amount']],
    body: (invoice.items || []).map(item => [item.description, String(item.quantity), pdfMoney(item.unit_price), pdfMoney(item.amount)]),
    foot: [['', '', 'Invoice total', pdfMoney(invoice.total)]],
    margin: { left: M, right: M },
    styles: { font: rupeeFont ? 'NotoSansDevanagari' : 'helvetica', fontSize: 9, cellPadding: 3 },
    headStyles: { fillColor: [31, 58, 147], textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [240, 242, 248], textColor: 0, fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'right', cellWidth: 18 }, 2: { halign: 'right', cellWidth: 32 }, 3: { halign: 'right', cellWidth: 32 } },
  });
  const due = invoice.outstanding_amount;
  let y = doc.lastAutoTable.finalY + 12;
  doc.setFont(rupeeFont ? 'NotoSansDevanagari' : 'helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Paid: ${pdfMoney(invoice.paid_amount)}`, M, y);
  doc.text(`Outstanding: ${pdfMoney(due)}`, W - M, y, { align: 'right' });
  y += 12;
  const lab = invoice.lab || {};
  const paymentLines = [
    `Payment details · ${lab.lab_name || 'Creation Lab'}`,
    lab.bank_name && `Bank: ${lab.bank_name}`,
    lab.account_name && `Account name: ${lab.account_name}`,
    lab.account_number && `Account number: ${lab.account_number}`,
    lab.ifsc && `IFSC: ${lab.ifsc}`,
    lab.upi_id && `UPI: ${lab.upi_id}`,
    lab.phone && `Phone: ${lab.phone}`,
    lab.email && `Email: ${lab.email}`,
    lab.address && `Address: ${lab.address}`,
  ].filter(Boolean);
  doc.setFont(rupeeFont ? 'NotoSansDevanagari' : 'helvetica', 'normal');
  doc.setFontSize(9);
  for (const line of paymentLines) { doc.text(String(line).slice(0, 110), M, y); y += 5; }
  doc.save(`${invoice.invoice_number || 'invoice'}.pdf`);
}

function render(invoice) {
  const lab = invoice.lab || {};
  const status = invoice.status === 'paid' ? ['Paid', 'paid'] : invoice.status === 'partially_paid' ? ['Partially paid', 'partial'] : ['Payment due', ''];
  const rows = (invoice.items || []).map(item => `<tr><td>${escapeHtml(item.description)}</td><td class="num">${escapeHtml(item.quantity)}</td><td class="num">${money.format(Number(item.unit_price))}</td><td class="num">${money.format(Number(item.amount))}</td></tr>`).join('');
  const paymentRows = [
    ['Bank', lab.bank_name], ['Account name', lab.account_name], ['Account number', lab.account_number],
    ['IFSC', lab.ifsc], ['UPI ID', lab.upi_id], ['Phone', lab.phone], ['Email', lab.email], ['Address', lab.address],
  ].filter(([, value]) => value).map(([label, value]) => `<div><span>${label}</span><b>${escapeHtml(value)}</b></div>`).join('');
  root.setAttribute('aria-busy', 'false');
  root.innerHTML = `
    <div class="public-invoice-head"><div><span class="eyebrow">Invoice</span><h1>${escapeHtml(invoice.lab?.lab_name || 'Creation Lab')}</h1><div class="invoice-number">${escapeHtml(invoice.invoice_number)}</div></div><span class="status-pill ${status[1]}">${status[0]}</span></div>
    <div class="invoice-parties"><div class="info-block"><span class="eyebrow">Bill to</span><strong>${escapeHtml(invoice.doctor_name)}</strong></div><div class="info-block"><span class="eyebrow">Invoice period</span><strong>${date(invoice.start_date)} – ${date(invoice.end_date)}</strong></div></div>
    <div class="table-wrap"><table class="items"><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No line items are available.</td></tr>'}</tbody></table></div>
    <div class="totals"><div class="total-line"><span>Invoice total</span><strong>${money.format(Number(invoice.total))}</strong></div><div class="total-line"><span>Payments recorded</span><strong>${money.format(Number(invoice.paid_amount))}</strong></div><div class="total-line due"><span>Outstanding</span><strong>${money.format(Number(invoice.outstanding_amount))}</strong></div></div>
    ${paymentRows ? `<section class="payment-box"><h2>Payment details</h2><div class="payment-grid">${paymentRows}</div><p class="small-note">If paying by bank transfer or UPI, use the invoice number as the payment reference and share the transaction reference with Creation Lab.</p></section>` : '<p class="small-note">Contact Creation Lab for payment instructions.</p>'}
    <div class="actions"><button class="btn" id="public-print" type="button">Download PDF</button></div>`;
  document.getElementById('public-print').addEventListener('click', async event => {
    event.currentTarget.disabled = true;
    try { await createPublicPdf(invoice); }
    catch { setState('PDF unavailable', 'Please try again or contact Creation Lab.', true); }
    finally { if (event.currentTarget.isConnected) event.currentTarget.disabled = false; }
  });
}

async function loadPublicInvoice() {
  const token = location.hash.slice(1).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(token)) {
    setState('Invoice link required', 'Open the secure link provided by Creation Lab.', true);
    return;
  }
  const env = window.__ENV__ || {};
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    setState('Temporarily unavailable', 'Invoice sharing is not configured. Please contact Creation Lab.', true);
    return;
  }
  try {
    const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, '')}/functions/v1/invoice-public`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 410 && result.status === 'expired') return setState('Link expired', 'Ask Creation Lab to issue a new invoice link.');
    if (response.status === 410 && result.status === 'revoked') return setState('Link revoked', 'This invoice link is no longer available. Ask Creation Lab to issue a new one.');
    if (response.status === 410 && result.status === 'void') return setState('Invoice voided', 'This invoice has been cancelled. Contact Creation Lab if you need clarification.');
    if (response.status === 429) return setState('Please wait before retrying', result.error || 'This invoice link is temporarily rate limited. Try again in a minute.');
    if (!response.ok || !result.invoice_number) return setState('Invoice unavailable', 'This link is invalid or temporarily unavailable. Contact Creation Lab if you need help.', true);
    render(result);
  } catch {
    setState('Connection unavailable', 'Check your connection and reopen the secure invoice link.', true);
  }
}

loadPublicInvoice();
