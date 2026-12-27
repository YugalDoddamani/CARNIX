const INR_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const INR_EXACT_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Format a monetary value consistently across the application. */
export function formatMoney(value) {
  const amount = Number(value);
  return INR_FORMATTER.format(Number.isFinite(amount) ? amount : 0);
}

/**
 * Invoices are stored to the paise, so invoice figures keep both decimal places.
 * Rounding them to whole rupees made a partly paid invoice look settled.
 */
export function formatMoneyExact(value) {
  const amount = Number(value);
  return INR_EXACT_FORMATTER.format(Number.isFinite(amount) ? amount : 0);
}
