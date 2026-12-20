export const STUDENT_STATUS = {
  PRESENT: { label: 'Present', short: 'P', tone: 'success' },
  ABSENT: { label: 'Absent', short: 'A', tone: 'danger' },
  LATE: { label: 'Late', short: 'L', tone: 'warning' },
  EXCUSED: { label: 'Excused', short: 'E', tone: 'neutral' },
};

export const STAFF_STATUS_LABEL = {
  PRESENT: 'Present',
  LATE: 'Late',
  ABSENT: 'Absent',
  ON_LEAVE: 'On leave',
  EXCUSED: 'Excused',
};

/** Today where this device is, as YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString('en-CA');

const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (day, n) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};

/** Date ranges of the daily, weekly and monthly reports. weekStartsOn: 0 = Sunday. */
export function period(kind, day, weekStartsOn = 6) {
  if (kind === 'day') return { from: day, to: day };
  if (kind === 'week') {
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    const from = addDays(day, -((dow - weekStartsOn + 7) % 7));
    return { from, to: addDays(from, 6) };
  }
  const [y, m] = day.split('-').map(Number);
  return { from: `${day.slice(0, 7)}-01`, to: iso(new Date(Date.UTC(y, m, 0))) };
}

export const percent = (rate) => (rate === null || rate === undefined ? '—' : `${rate}%`);
