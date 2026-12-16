export const DEFAULT_DELIVERY_PREFERENCES = Object.freeze({
  minimum_working_days: 7,
  working_week: [1, 2, 3, 4, 5],
});

export function normalizeDeliveryPreferences(value = {}) {
  const minimum = Number.parseInt(value.minimum_working_days, 10);
  const workingWeek = Array.isArray(value.working_week)
    ? [...new Set(value.working_week.map(Number).filter(day => Number.isInteger(day) && day >= 1 && day <= 7))].sort((a, b) => a - b)
    : [...DEFAULT_DELIVERY_PREFERENCES.working_week];
  return {
    minimum_working_days: Number.isInteger(minimum) ? Math.min(90, Math.max(0, minimum)) : DEFAULT_DELIVERY_PREFERENCES.minimum_working_days,
    working_week: workingWeek.length ? workingWeek : [...DEFAULT_DELIVERY_PREFERENCES.working_week],
  };
}

function utcDate(dateKey) {
  const [year, month, day] = String(dateKey).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function dateKey(date) {
  return date.toISOString().slice(0, 10);
}

export function isWorkingDeliveryDate(value, workingWeek = DEFAULT_DELIVERY_PREFERENCES.working_week) {
  if (!value) return false;
  const date = utcDate(value);
  if (Number.isNaN(date.getTime())) return false;
  const isoWeekday = date.getUTCDay() || 7;
  return workingWeek.includes(isoWeekday);
}

/** Add working days after the start date; weekends/non-working days are skipped. */
export function minimumDeliveryDate(startDate, minimumWorkingDays = 7, workingWeek = DEFAULT_DELIVERY_PREFERENCES.working_week) {
  const prefs = normalizeDeliveryPreferences({ minimum_working_days: minimumWorkingDays, working_week: workingWeek });
  const result = utcDate(startDate);
  if (Number.isNaN(result.getTime())) throw new Error('A valid start date is required.');
  let remaining = prefs.minimum_working_days;
  while (remaining > 0) {
    result.setUTCDate(result.getUTCDate() + 1);
    const isoWeekday = result.getUTCDay() || 7;
    if (prefs.working_week.includes(isoWeekday)) remaining -= 1;
  }
  while (!prefs.working_week.includes(result.getUTCDay() || 7)) {
    result.setUTCDate(result.getUTCDate() + 1);
  }
  return dateKey(result);
}

export function isDeliveryDateAvailable(value, earliestDate, workingWeek = DEFAULT_DELIVERY_PREFERENCES.working_week) {
  return Boolean(value && value >= earliestDate && isWorkingDeliveryDate(value, workingWeek));
}
