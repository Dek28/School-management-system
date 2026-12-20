import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { formatMoney } from '@sms/shared';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { FormField, Input, Select } from '../../components/ui/Field.jsx';
import { api } from '../../services/apiClient.js';
import { fullNameOf } from '../students/common.js';

export const PAYMENT_STATUS = {
  PENDING_CONFIRMATION: { tone: 'warning', label: 'Waiting for confirmation' },
  CONFIRMED: { tone: 'success', label: 'Confirmed' },
  REJECTED: { tone: 'danger', label: 'Rejected' },
  REVERSED: { tone: 'neutral', label: 'Reversed' },
};
export const INVOICE_STATE = {
  ISSUED: { tone: 'neutral', label: 'To pay' },
  PARTIALLY_PAID: { tone: 'warning', label: 'Partly paid' },
  OVERDUE: { tone: 'danger', label: 'Overdue' },
  PAID: { tone: 'success', label: 'Paid' },
  CANCELLED: { tone: 'neutral', label: 'Cancelled' },
};
export const FLAG_LABEL = {
  OFFLINE_DISABLED: 'Offline payments were switched off',
  OVER_LIMIT: 'Above the offline limit',
  OVER_DAILY_LIMIT: 'Above the daily offline limit',
  POSSIBLE_DUPLICATE: 'Possible duplicate',
  MORE_THAN_OWED: 'More than is owed',
};
export const title = (code) => code[0] + code.slice(1).toLowerCase().replaceAll('_', ' ');
export const money = (value, currency) =>
  value === null || value === undefined ? '—' : formatMoney(value, currency);
export const localToday = () => new Date().toLocaleDateString('sv-SE');

/** The students held on this device, so that picking one works with or without a connection. */
export function useStudents() {
  const { db } = useOffline();
  const [students, setStudents] = useState([]);
  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(() => db.students.toArray()).subscribe({
      next: (rows) =>
        setStudents(
          rows
            .filter((s) => !s.archivedAt)
            .map((s) => ({ id: s.id, name: fullNameOf(s), admissionNo: s.admissionNo ?? '' }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        ),
      error: () => {},
    });
    return () => sub.unsubscribe();
  }, [db]);
  return students;
}

/** Search box plus list: a school has too many students for a plain drop-down. */
export function StudentPicker({ students, value, onChange }) {
  const [search, setSearch] = useState('');
  const text = search.trim().toLowerCase();
  const matches = students
    .filter((s) => !text || `${s.name} ${s.admissionNo}`.toLowerCase().includes(text))
    .slice(0, 50);
  const chosen = students.find((s) => s.id === value);
  if (chosen && !matches.includes(chosen)) matches.unshift(chosen);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <FormField label="Find student">
        {(a) => (
          <Input
            {...a}
            value={search}
            placeholder="Name or admission number"
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
      </FormField>
      <FormField label="Student">
        {(a) => (
          <Select {...a} value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="">Choose a student</option>
            {matches.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.admissionNo})
              </option>
            ))}
          </Select>
        )}
      </FormField>
    </div>
  );
}

/** Calls the API, then reloads whatever the caller lists; keeps the message for the screen. */
export function useAction(...reloads) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(path, options) {
    setError('');
    setBusy(true);
    try {
      const res = await api(path, options);
      reloads.forEach((r) => r());
      return res.data;
    } catch (err) {
      // Field errors are shown by the form that sent them.
      if (!err?.details?.length) setError(err.message);
      throw err;
    } finally {
      setBusy(false);
    }
  }
  return { run, error, busy, setError };
}

export function Table({ head, rows, empty = 'Nothing here yet.' }) {
  if (!rows.length) return <p className="p-4 text-sm text-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-xs tracking-wide text-muted uppercase">
            {head.map((h) => (
              <th key={h.label} className={`px-3 py-2 ${h.end ? 'text-end' : 'text-start'}`}>
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line/60 last:border-0">
              {r.cells.map((c, i) => (
                <td
                  key={head[i].label}
                  className={`px-3 py-2 align-top ${head[i].end ? 'text-end tabular-nums' : ''}`}
                >
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LinkButton({ children, danger, ...props }) {
  return (
    <button
      type="button"
      className={`me-3 text-xs hover:underline ${danger ? 'text-danger' : 'text-primary'}`}
      {...props}
    >
      {children}
    </button>
  );
}
