/** Last day of a period that starts on `start` (a UTC midnight). */
export function addPeriod(start, unit, count = 1) {
  const end = new Date(start);
  if (unit === 'DAYS') {
    end.setUTCDate(end.getUTCDate() + count - 1);
    return end;
  }
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + (unit === 'ANNUAL' ? 12 : 1));
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  // A start on a day the target month lacks (31 January) ends on that month's last day.
  if (day > last) end.setUTCDate(last);
  else end.setUTCDate(day - 1);
  return end;
}
