export const LIST_PAGE_SIZE = 25;

/** Return a bounded page slice while keeping the original collection untouched. */
export function pageWindow(items, requestedPage, pageSize = LIST_PAGE_SIZE) {
  const size = Math.max(1, Number.parseInt(pageSize, 10) || LIST_PAGE_SIZE);
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const numericPage = Number.parseInt(requestedPage, 10);
  const page = Math.min(pageCount, Math.max(1, Number.isFinite(numericPage) ? numericPage : 1));
  const startIndex = (page - 1) * size;
  return {
    items: items.slice(startIndex, startIndex + size),
    page,
    pageCount,
    total,
    start: total ? startIndex + 1 : 0,
    end: Math.min(startIndex + size, total),
  };
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

/** Render shared, keyboard-accessible controls. Counts refer to records currently loaded in this view. */
export function renderPagination(window, listName) {
  const label = escapeHtml(listName);
  const count = window.total
    ? `Showing ${window.start}–${window.end} of ${window.total} loaded`
    : 'No matching records';
  if (window.pageCount <= 1) {
    return `<div class="list-pagination"><p class="list-pagination-count" role="status" aria-live="polite">${count}</p></div>`;
  }
  return `<div class="list-pagination"><p class="list-pagination-count" role="status" aria-live="polite">${count}</p><nav class="list-pagination-controls" aria-label="${label} pages"><button type="button" data-list-page="${label}" data-page="${window.page - 1}" aria-label="Previous page of ${label}" ${window.page === 1 ? 'disabled' : ''}>Previous</button><span aria-current="page" tabindex="-1">Page ${window.page} of ${window.pageCount}</span><button type="button" data-list-page="${label}" data-page="${window.page + 1}" aria-label="Next page of ${label}" ${window.page === window.pageCount ? 'disabled' : ''}>Next</button></nav></div>`;
}
