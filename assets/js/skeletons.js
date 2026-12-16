const repeat = (count, render) => Array.from({ length: count }, (_, index) => typeof render === 'function' ? render(index) : render).join('');
const shape = (size = '', extra = '') => `<span class="sk-shape ${size} ${extra}" aria-hidden="true"></span>`;
const header = (action = true) => `<header class="sk-header"><div class="sk-heading"><span class="sk-kicker">${shape('sk-kicker-shape')}</span>${shape('sk-title')}<div class="sk-subtitle">${shape('sk-copy sk-copy-wide')}</div></div>${action ? shape('sk-button') : ''}</header>`;
const stats = (count = 4) => `<div class="sk-stats">${repeat(count, () => `<div class="sk-stat">${shape('sk-label')}${shape('sk-value')}${shape('sk-copy sk-copy-short')}</div>`)}</div>`;
const controls = (chips = 3) => `<div class="sk-controls"><div class="sk-search">${shape('sk-search-icon')}${shape('sk-search-copy')}</div><div class="sk-filters">${repeat(chips, () => shape('sk-chip'))}</div>${shape('sk-button sk-button-small')}</div>`;
const table = (rows = 6, cols = 5) => `<section class="sk-panel sk-table-panel"><div class="sk-panel-heading">${shape('sk-section-title')}${shape('sk-copy sk-copy-short')}</div><div class="sk-table-grid" style="--sk-cols:${cols}"><div class="sk-table-head">${repeat(cols, () => shape('sk-label'))}</div>${repeat(rows, row => `<div class="sk-table-row">${repeat(cols, col => `<div class="sk-cell">${col === 0 ? shape('sk-avatar') : ''}<span>${shape(`sk-copy ${col === 0 ? 'sk-copy-mid' : row % 2 ? 'sk-copy-short' : 'sk-copy-mid'}`)}${col === 0 ? shape('sk-copy sk-copy-tiny') : ''}</span></div>`)}</div>`)}</div></section>`;
const cardList = (count = 4, style = 'row') => `<div class="sk-card-list sk-card-list-${style}">${repeat(count, () => `<article class="sk-list-card">${shape('sk-avatar') }<div class="sk-list-copy">${shape('sk-copy sk-copy-mid')}${shape('sk-copy sk-copy-short')}</div>${shape('sk-chip')}</article>`)}</div>`;
const panel = (rows = 4) => `<section class="sk-panel sk-panel-stack"><div class="sk-panel-heading">${shape('sk-section-title')}${shape('sk-copy sk-copy-short')}</div>${repeat(rows, () => `<div class="sk-detail-row">${shape('sk-copy sk-copy-short')}${shape('sk-copy sk-copy-mid')}</div>`)}</section>`;
const formPanel = (fields = 4) => `<section class="sk-panel sk-form-panel"><div class="sk-panel-heading">${shape('sk-section-title')}${shape('sk-copy sk-copy-short')}</div><div class="sk-form-grid">${repeat(fields, index => `<div class="sk-field ${index === fields - 1 && fields > 3 ? 'sk-field-wide' : ''}">${shape('sk-label')}${shape('sk-input')}</div>`)}</div>${shape('sk-button')}</section>`;
const board = (lanes = 4) => `<div class="sk-board">${repeat(lanes, () => `<section class="sk-lane"><header>${shape('sk-section-title')}${shape('sk-count')}</header>${repeat(2, () => `<article class="sk-board-card">${shape('sk-copy sk-copy-mid')}${shape('sk-copy sk-copy-short')}${shape('sk-copy sk-copy-tiny')}${shape('sk-chip')}</article>`)}</section>`)}</div>`;
const chart = (height = 'sk-chart-tall') => `<section class="sk-panel sk-chart-panel"><div class="sk-panel-heading">${shape('sk-section-title')}${shape('sk-copy sk-copy-short')}</div><div class="sk-chart ${height}"><div class="sk-chart-bars">${repeat(8, index => `<span style="--bar:${32 + ((index * 17 + 23) % 61)}%"></span>`)}</div></div></section>`;
const wrapper = (key, body) => `<section class="sk-page" data-skeleton-for="${key}" role="status" aria-label="Loading ${key || 'overview'}"><span class="sr-only">Loading page content</span><div class="sk-content" aria-hidden="true">${body}</div></section>`;

export function renderRouteSkeleton(key, options = {}) {
  const pageHead = header(true);
  let body;
  switch (key) {
    case '':
      body = `${header(false)}${stats()}<div class="sk-dashboard-grid">${chart()}<section class="sk-panel sk-snapshot">${shape('sk-section-title')}${repeat(4, () => `<div class="sk-snapshot-row">${shape('sk-label')}${shape('sk-value sk-value-small')}</div>`)}</section></div>${cardList(4)}<div class="sk-two-panels">${panel(3)}${panel(3)}</div>`;
      break;
    case 'cases':
      body = `${pageHead}${stats(4)}${controls(4)}${table(7, 6)}`;
      break;
    case 'cases/new':
      body = `${pageHead}<div class="sk-entry-grid">${formPanel(4)}<aside>${panel(3)}${panel(3)}</aside></div>`;
      break;
    case 'production':
      body = options.caseDetail
        ? `${header(false)}<div class="sk-detail-toolbar">${shape('sk-copy sk-copy-short')}${shape('sk-button sk-button-small')}</div><div class="sk-panel sk-case-summary">${shape('sk-chip')}${shape('sk-title')}${shape('sk-copy sk-copy-wide')}</div><div class="sk-case-detail-grid"><div>${panel(5)}${panel(4)}${panel(4)}</div><aside>${panel(4)}${panel(5)}</aside></div>`
        : `${pageHead}${stats(4)}${controls(1)}${board(4)}`;
      break;
    case 'dispatch':
      body = `${pageHead}${stats(3)}${controls(2)}<div class="sk-dispatch-grid"><section class="sk-panel sk-tray-panel">${shape('sk-section-title')}${repeat(3, () => `<div class="sk-tray-row">${shape('sk-count')}${shape('sk-copy sk-copy-mid')}${shape('sk-copy sk-copy-short')}</div>`)}</section><aside>${panel(4)}${cardList(2)}</aside></div>`;
      break;
    case 'delivery':
      body = `${pageHead}<div class="sk-delivery-summary">${stats(3)}${shape('sk-button')}</div>${controls(2)}${cardList(4, 'stops')}`;
      break;
    case 'doctor-directory':
      body = `${pageHead}${stats(3)}${controls(2)}${table(6, 5)}`;
      break;
    case 'tickets':
      body = `${pageHead}${controls(3)}${cardList(4, 'tickets')}`;
      break;
    case 'billing':
      body = `${pageHead}${stats(4)}${controls(2)}${table(5, 6)}${panel(3)}`;
      break;
    case 'expenses':
      body = `${pageHead}${stats(4)}${controls(4)}${table(6, 6)}`;
      break;
    case 'pl':
      body = `${pageHead}${stats(4)}${chart()}<div class="sk-two-panels">${panel(6)}${panel(4)}</div>`;
      break;
    case 'price-list':
      body = `${pageHead}${controls(1)}${table(8, 4)}`;
      break;
    case 'inventory':
      body = `${pageHead}${stats(4)}${controls(3)}${table(7, 6)}`;
      break;
    case 'control-panel':
      body = `${pageHead}${controls(3)}${stats(3)}${formPanel(4)}<div class="sk-two-panels">${panel(4)}${panel(4)}</div>`;
      break;
    case 'data-tools':
      body = `${pageHead}<div class="sk-data-panels">${formPanel(3)}${formPanel(3)}</div>${panel(4)}`;
      break;
    case 'activity-log':
      body = `${pageHead}${controls(3)}${table(8, 5)}`;
      break;
    default:
      body = `${pageHead}${stats(3)}${controls(2)}${table(5, 5)}`;
  }
  return wrapper(key, body);
}
