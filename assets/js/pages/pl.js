import { supabase } from '../supabase.js?v=20261212-ui';
import { formatMoney } from '../formatting.js';
import { loadInvoiceLedger, summariseLedger, roundMoney } from '../finance.js?v=20261227-money';

let chartInstance = null;
let chartThemeListenerAdded = false;
let currentYear = new Date().getFullYear();

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

// ---------- Load ----------
// Money comes from the invoice/payment ledger, never from the case flag.
async function loadYear(year) {
  const start = `${year}-01-01`;
  const end   = `${year}-12-31`;

  const [ledger, expenseResult] = await Promise.all([
    loadInvoiceLedger(),
    supabase
      .from('expenses')
      .select('date, amount, category, is_asset, status')
      .gte('date', start)
      .lte('date', end),
  ]);
  if (expenseResult.error) throw expenseResult.error;

  return {
    summary: summariseLedger(ledger, year),
    expenses: expenseResult.data ?? [],
  };
}

// ---------- Compute ----------
function buildMonthly(summary, expenses) {
  const months = summary.months.map((month, index) => ({
    idx: index,
    label: MONTHS[index],
    billed: month.billed,
    collected: month.collected,
    expenses: 0,
    net: 0,
    margin: 0,
  }));

  for (const e of expenses) {
    if (e.status && e.status !== 'Paid') continue;
    if (!e.date) continue;
    const m = Number(e.date.slice(5, 7)) - 1;
    if (m >= 0 && m < 12) months[m].expenses += Number(e.amount || 0);
  }

  for (const m of months) {
    m.expenses = roundMoney(m.expenses);
    m.net = roundMoney(m.collected - m.expenses);
    m.margin = m.collected > 0 ? (m.net / m.collected) * 100 : 0;
  }

  return months;
}

function categoryBreakdown(expenses) {
  const totals = {};
  for (const e of expenses) {
    if (e.status && e.status !== 'Paid') continue;
    const cat = e.category || 'Other';
    totals[cat] = (totals[cat] || 0) + Number(e.amount || 0);
  }
  return Object.entries(totals)
    .map(([cat, amount]) => ({ cat, amount }))
    .sort((a, b) => b.amount - a.amount);
}

function ytd(months, key) {
  return roundMoney(months.reduce((s, m) => s + m[key], 0));
}

function inr(n) {
  return formatMoney(n);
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
export async function renderPL() {
  const { summary, expenses } = await loadYear(currentYear);
  const months = buildMonthly(summary, expenses);
  const cats = categoryBreakdown(expenses);

  const billed = ytd(months, 'billed');
  const collected = ytd(months, 'collected');
  const expenseTotal = ytd(months, 'expenses');
  const net = roundMoney(collected - expenseTotal);
  const margin = collected > 0 ? (net / collected) * 100 : 0;

  const bestMonth = months.reduce((best, m) => m.net > best.net ? m : best, months[0]);
  const activeMonths = months.filter(m => m.billed > 0 || m.collected > 0 || m.expenses > 0);

  return `
    <div class="pl-header">
      <div>
        <h1>Profit &amp; Loss</h1>
        <p>FINANCE / REPORTING · ${currentYear} · Collected payments and recorded expenses</p>
      </div>
      <label class="pl-year">
        <span>Year</span>
        <select id="pl-year">
          ${[currentYear + 1, currentYear, currentYear - 1, currentYear - 2].map(y =>
            `<option value="${y}" ${y === currentYear ? 'selected' : ''}>${y}</option>`
          ).join('')}
        </select>
      </label>
    </div>

    <div class="kpi-row">
      ${statCard('Collected', inr(collected), `${inr(billed)} billed this year`, 'primary')}
      ${statCard('Outstanding', inr(summary.outstanding), `${summary.outstandingCount} invoice${summary.outstandingCount === 1 ? '' : 's'} still owed`, summary.outstanding > 0 ? 'warning' : '')}
      ${statCard('Expenses', inr(expenseTotal), `${expenses.length} entries`, 'warning')}
      ${statCard('Net profit', inr(net), `${margin.toFixed(1)}% of collected`, net >= 0 ? 'success' : 'danger')}
    </div>

    <div class="pl-chart-card">
      <div class="dash-card-head">
        <div>
          <h4>Collected vs Expenses</h4>
          <span class="dash-card-sub">Cash in and cash out for ${currentYear}</span>
        </div>
      </div>
      <div class="chart-wrap pl-chart">
        ${activeMonths.length ? '<canvas id="pl-chart"></canvas>' : '<div class="pl-chart-empty" role="status">No data yet for this year.</div>'}
      </div>
    </div>

    <div class="pl-grid">
      <div class="pl-section">
        <div class="dash-card-head">
          <div>
            <h4>Monthly breakdown</h4>
            <span class="dash-card-sub">${activeMonths.length} active month${activeMonths.length === 1 ? '' : 's'} · best month ${bestMonth.net ? bestMonth.label : '—'}</span>
          </div>
        </div>
        ${activeMonths.length ? `
          <div class="table-wrap pl-monthly-table-wrap" role="region" aria-label="Monthly financial breakdown" tabindex="0">
            <p class="pl-monthly-scroll-hint">Scroll horizontally to see all columns</p>
            <table class="data-table pl-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th class="num">Billed</th>
                  <th class="num">Collected</th>
                  <th class="num">Expenses</th>
                  <th class="num">Net</th>
                  <th class="num">Margin</th>
                </tr>
              </thead>
              <tbody>
                ${months.map(m => {
  const active = m.billed > 0 || m.collected > 0 || m.expenses > 0;
  if (!active) return '';
  return `
    <tr>
      <td data-label="Month"><b>${m.label}</b></td>
      <td data-label="Billed" class="num">${inr(m.billed)}</td>
      <td data-label="Collected" class="num">${inr(m.collected)}</td>
      <td data-label="Expenses" class="num">${inr(m.expenses)}</td>
      <td data-label="Net" class="num ${m.net < 0 ? 'cell-overdue' : ''}"><b>${inr(m.net)}</b></td>
      <td data-label="Margin" class="num">${m.collected ? m.margin.toFixed(0) + '%' : '—'}</td>
    </tr>
  `;
}).join('')}
               <tr class="pl-total-row">
  <td data-label="Month"><b>Total</b></td>
  <td data-label="Billed" class="num"><b>${inr(billed)}</b></td>
  <td data-label="Collected" class="num"><b>${inr(collected)}</b></td>
  <td data-label="Expenses" class="num"><b>${inr(expenseTotal)}</b></td>
  <td data-label="Net" class="num ${net < 0 ? 'cell-overdue' : ''}"><b>${inr(net)}</b></td>
  <td data-label="Margin" class="num"><b>${margin.toFixed(1)}%</b></td>
</tr>
              </tbody>
            </table>
          </div>
        ` : '<div class="empty-row">No invoices, payments or expenses logged for this year</div>'}
      </div>

      <div class="pl-section">
        <div class="dash-card-head">
          <div>
            <h4>Expense categories</h4>
            <span class="dash-card-sub">Where money went in ${currentYear}</span>
          </div>
        </div>
        ${cats.length ? `
          <div class="pl-cats">
            ${cats.map(c => {
              const pct = expenseTotal > 0 ? (c.amount / expenseTotal) * 100 : 0;
              return `
                <div class="pl-cat">
                  <div class="pl-cat-head">
                    <span>${escapeHtml(c.cat)}</span>
                    <b>${inr(c.amount)}</b>
                  </div>
                  <div class="pl-cat-bar">
                    <div class="pl-cat-fill" style="width:${pct.toFixed(1)}%"></div>
                  </div>
                  <div class="pl-cat-pct">${pct.toFixed(1)}%</div>
                </div>
              `;
            }).join('')}
          </div>
        ` : '<div class="empty-row">No expenses logged yet</div>'}
      </div>
    </div>
  `;
}

// ---------- Wire ----------
function updatePLChartTheme() {
  if (!chartInstance) return;
  const styles = getComputedStyle(document.documentElement);
  const primary = styles.getPropertyValue('--primary').trim();
  const danger = styles.getPropertyValue('--danger').trim();
  const muted = styles.getPropertyValue('--text-muted').trim();
  const border = styles.getPropertyValue('--border').trim();
  chartInstance.data.datasets[0].backgroundColor = primary;
  chartInstance.data.datasets[1].backgroundColor = danger;
  chartInstance.options.plugins.legend.labels.color = muted;
  chartInstance.options.scales.x.ticks.color = muted;
  chartInstance.options.scales.y.ticks.color = muted;
  chartInstance.options.scales.y.grid.color = border;
  chartInstance.update('none');
}

export function wirePL() {
  if (!chartThemeListenerAdded) {
    window.addEventListener('carnix:theme-change', updatePLChartTheme);
    chartThemeListenerAdded = true;
  }
  const canvas = document.getElementById('pl-chart');
  if (!canvas) return;
  if (typeof Chart === 'undefined') {
    const fallback = document.createElement('div');
    fallback.className = 'pl-chart-empty';
    fallback.setAttribute('role', 'status');
    fallback.textContent = 'Chart unavailable. Refresh to try again.';
    canvas.replaceWith(fallback);
    return;
  }

  if (chartInstance) { chartInstance.destroy(); chartInstance = null; }
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;

  const yearSel = document.getElementById('pl-year');
  yearSel?.addEventListener('change', async () => {
    currentYear = Number(yearSel.value);
    const main = document.getElementById('app');
    main.innerHTML = '<div class="page-loading"><span class="loader"></span></div>';
    const html = await renderPL();
    main.innerHTML = html;
    wirePL();
  });

  // Load data for the chart
  (async () => {
    try {
      const { summary, expenses } = await loadYear(currentYear);
      const months = buildMonthly(summary, expenses);

      const styles = getComputedStyle(document.documentElement);
      const primary = styles.getPropertyValue('--primary').trim() || '#1E3F73';
      const danger  = styles.getPropertyValue('--danger').trim()  || '#8C2F2A';
      const textColor = styles.getPropertyValue('--text-muted').trim() || '#6B7280';

      chartInstance = new Chart(canvas, {
        type: 'bar',
        data: {
          labels: months.map(m => m.label),
          datasets: [
            {
              label: 'Collected',
              data: months.map(m => m.collected),
              backgroundColor: primary,
              borderRadius: 5,
              barPercentage: 0.7,
              categoryPercentage: 0.5,
            },
            {
              label: 'Expenses',
              data: months.map(m => m.expenses),
              backgroundColor: danger,
              borderRadius: 5,
              barPercentage: 0.7,
              categoryPercentage: 0.5,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              display: true,
              position: 'top',
              align: 'end',
              labels: {
                boxWidth: 10,
                boxHeight: 10,
                usePointStyle: true,
                pointStyle: 'rectRounded',
                color: textColor,
                font: { size: 11 },
              },
            },
            tooltip: {
              displayColors: false,
              callbacks: {
                label: (item) => `${item.dataset.label}: ${inr(item.parsed.y)}`,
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
                callback: (val) => formatMoney(val),
              },
              grid: { color: styles.getPropertyValue('--border').trim() || '#e2e6e8', drawBorder: false },
            },
          },
        },
      });
    } catch (err) {
      console.error('P&L chart error:', err);
    }
  })();
}
