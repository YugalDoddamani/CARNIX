// One place that answers "how much money is there?".
//
// The ledger (`payments`) is the only source of truth for cash. The boolean
// flag on a case is not a payment record and is refused by the database on new
// cases, so nothing here reads it.
//
// Per-invoice paid/outstanding figures come from the database function
// `invoice_payment_summaries`, which also knows how to treat invoices that were
// marked "paid" before the payment ledger existed (legacy paid). Month-by-month
// collections come from the ledger rows themselves.
import { supabase } from './supabase.js';

export const roundMoney = value => Math.round((Number(value) || 0) * 100) / 100;

const IST = 'Asia/Kolkata';
const isoDateInIst = value => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-CA', { timeZone: IST });
};
export const monthKey = value => isoDateInIst(value).slice(0, 7);

async function fetchAllRows(build, pageSize = 1000) {
  const rows = [];
  for (let page = 0; ; page += 1) {
    const { data, error } = await build().range(page * pageSize, (page + 1) * pageSize - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

let cachedLedger = null;
let cachedAt = 0;
const CACHE_MS = 5000;

/**
 * Loads every invoice, its payment summary and every ledger row.
 * Volumes are small (one invoice per doctor per month), so the whole ledger is
 * read once and summarised in the browser. A five-second cache stops one page
 * render (table + chart) from reading the same ledger twice.
 */
export async function loadInvoiceLedger({ fresh = false } = {}) {
  if (!fresh && cachedLedger && Date.now() - cachedAt < CACHE_MS) return cachedLedger;
  const ledger = await fetchLedger();
  cachedLedger = ledger;
  cachedAt = Date.now();
  return ledger;
}

if (typeof window !== 'undefined') {
  window.addEventListener('carnix:data-changed', () => {
    cachedLedger = null;
    cachedAt = 0;
  });
}

async function fetchLedger() {
  const invoices = await fetchAllRows(() => supabase
    .from('invoices')
    .select('id,invoice_number,doctor_name,total,status,generated_at,start_date,end_date')
    .order('generated_at', { ascending: false })
    .order('id', { ascending: false }));

  const summaries = new Map();
  for (let offset = 0; offset < invoices.length; offset += 500) {
    const ids = invoices.slice(offset, offset + 500).map(invoice => invoice.id);
    const { data, error } = await supabase.rpc('invoice_payment_summaries', { p_invoice_ids: ids });
    if (error) throw error;
    for (const row of data ?? []) summaries.set(row.invoice_id, row);
  }

  const payments = await fetchAllRows(() => supabase
    .from('payments')
    .select('id,invoice_id,amount,entry_type,status,created_at')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false }));

  return { invoices, summaries, payments };
}

function emptyMonths(year) {
  return Array.from({ length: 12 }, (_, index) => ({
    key: `${year}-${String(index + 1).padStart(2, '0')}`,
    label: new Date(Date.UTC(year, index, 1)).toLocaleDateString('en-IN', { month: 'short' }),
    month: index + 1,
    billed: 0,
    collected: 0,
  }));
}

/**
 * Year summary: what was invoiced, what was actually collected and what is still owed.
 * `outstanding` is a live balance across all invoices, not just this year's,
 * because an unpaid invoice from last year is still money owed today.
 */
export function summariseLedger(ledger, year) {
  const months = emptyMonths(year);
  const byKey = new Map(months.map(month => [month.key, month]));
  let outstanding = 0;
  let outstandingCount = 0;

  for (const invoice of ledger.invoices) {
    if (invoice.status === 'void') continue;
    const summary = ledger.summaries.get(invoice.id);
    const total = Number(invoice.total) || 0;
    const month = byKey.get(monthKey(invoice.generated_at));
    if (month) month.billed += total;

    const due = Number(summary?.outstanding_amount ?? 0);
    if (due > 0) {
      outstanding += due;
      outstandingCount += 1;
    }
    // Invoices settled before the payment ledger existed carry no payment rows.
    if (summary?.is_legacy_paid && month) month.collected += total;
  }

  for (const payment of ledger.payments) {
    if (payment.status !== 'confirmed') continue;
    const month = byKey.get(monthKey(payment.created_at));
    if (!month) continue;
    const signed = payment.entry_type === 'refund' ? -1 : 1;
    month.collected += signed * (Number(payment.amount) || 0);
  }

  for (const month of months) {
    month.billed = roundMoney(month.billed);
    month.collected = roundMoney(month.collected);
  }

  const billed = roundMoney(months.reduce((sum, month) => sum + month.billed, 0));
  const collected = roundMoney(months.reduce((sum, month) => sum + month.collected, 0));
  return { months, billed, collected, outstanding: roundMoney(outstanding), outstandingCount };
}

/** Convenience for the dashboard: just the money still owed. */
export async function loadOutstanding() {
  const ledger = await loadInvoiceLedger();
  const year = Number(isoDateInIst(new Date()).slice(0, 4));
  const { outstanding, outstandingCount } = summariseLedger(ledger, year);
  return { outstanding, outstandingCount };
}
