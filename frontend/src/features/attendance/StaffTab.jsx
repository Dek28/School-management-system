import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { Input, Select } from '../../components/ui/Field.jsx';
import { FilterBar, Panel } from '../../components/ui/Panel.jsx';
import { AsyncContent } from '../../components/ui/States.jsx';
import { api } from '../../services/apiClient.js';
import { useApi } from '../../hooks/useApi.js';
import { STAFF_STATUS_LABEL, percent, period, today } from './common.js';

/** The signed-in staff member's own check-in and check-out. Hidden for people without a record. */
export function MyAttendance() {
  const mine = useApi('/attendance/staff/me');
  const [error, setError] = useState('');
  if (!mine.data) return null;
  const r = mine.data.record;
  const clock = async (direction) => {
    setError('');
    try {
      await api(`/attendance/staff/me/check-${direction}`, { method: 'POST' });
      mine.reload();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <Panel
      className="mb-4"
      title="My attendance today"
      description={
        r
          ? `${STAFF_STATUS_LABEL[r.status]}${r.checkIn ? ` · in ${r.checkIn}` : ''}${r.checkOut ? ` · out ${r.checkOut}` : ''}`
          : 'Not checked in'
      }
      actions={
        <>
          {!r && (
            <Button size="sm" onClick={() => clock('in')}>
              Check in
            </Button>
          )}
          {r?.checkIn && !r.checkOut && (
            <Button size="sm" onClick={() => clock('out')}>
              Check out
            </Button>
          )}
        </>
      }
      bodyClassName={error ? 'p-4' : 'hidden'}
    >
      {error && <Alert>{error}</Alert>}
    </Panel>
  );
}

function DayRegister({ date, canManage, onSaved }) {
  const state = useApi(`/attendance/staff?date=${date}`);
  const [draft, setDraft] = useState({});
  const [message, setMessage] = useState({ kind: 'success', text: '' });
  useEffect(() => {
    setDraft({});
    setMessage({ kind: 'success', text: '' });
  }, [date]);

  const valueOf = (e) => draft[e.staffId] ?? e.record ?? { status: '', checkIn: '', checkOut: '' };
  const set = (e, patch) => setDraft((d) => ({ ...d, [e.staffId]: { ...valueOf(e), ...patch } }));

  async function save() {
    const entries = Object.entries(draft)
      .filter(([, v]) => v.status)
      .map(([staffId, v]) => ({
        staffId,
        status: v.status,
        checkIn: v.checkIn || null,
        checkOut: v.checkOut || null,
        remark: v.remark ?? null,
      }));
    if (!entries.length) return;
    try {
      await api('/attendance/staff', { method: 'POST', body: { date, entries } });
      setDraft({});
      setMessage({ kind: 'success', text: 'Staff attendance saved.' });
      state.reload();
      onSaved();
    } catch (err) {
      setMessage({ kind: 'error', text: err.message });
    }
  }

  const timeInput = (e, key, label) => {
    const v = valueOf(e);
    return (
      <Input
        type="time"
        aria-label={`${label} of ${e.fullName}`}
        value={v[key] ?? ''}
        disabled={!canManage || !['PRESENT', 'LATE'].includes(v.status)}
        onChange={(ev) => set(e, { [key]: ev.target.value })}
        className="!w-32"
      />
    );
  };

  return (
    <Panel
      title="Daily staff register"
      actions={
        canManage && (
          <Button size="sm" onClick={save} disabled={!Object.keys(draft).length}>
            Save
          </Button>
        )
      }
      bodyClassName="p-0"
    >
      {message.text && (
        <div className="p-3">
          <Alert kind={message.kind}>{message.text}</Alert>
        </div>
      )}
      <AsyncContent state={state}>
        {(data) => (
          <DataTable
            caption="Staff attendance"
            rows={(data?.entries ?? []).map((e) => ({ ...e, id: e.staffId }))}
            columns={[
              { key: 'name', header: 'Name', cell: (e) => `${e.fullName} (${e.employeeNo})` },
              {
                key: 'status',
                header: 'Status',
                cell: (e) => (
                  <Select
                    aria-label={`Status of ${e.fullName}`}
                    value={valueOf(e).status}
                    disabled={!canManage}
                    onChange={(ev) => set(e, { status: ev.target.value })}
                    className="!w-44"
                  >
                    <option value="">Not recorded</option>
                    {Object.entries(STAFF_STATUS_LABEL).map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </Select>
                ),
              },
              { key: 'in', header: 'Check-in', cell: (e) => timeInput(e, 'checkIn', 'Check-in') },
              {
                key: 'out',
                header: 'Check-out',
                cell: (e) => timeInput(e, 'checkOut', 'Check-out'),
              },
            ]}
            empty={<p className="p-4 text-sm text-muted">No staff employed on this date.</p>}
          />
        )}
      </AsyncContent>
    </Panel>
  );
}

export function StaffTab() {
  const { me } = useAuth();
  const [date, setDate] = useState(today);
  const month = period('month', date);
  const summary = useApi(`/attendance/staff/summary?from=${month.from}&to=${month.to}`);
  return (
    <>
      <FilterBar>
        <Input
          type="date"
          aria-label="Staff date"
          value={date}
          max={today()}
          onChange={(e) => e.target.value && setDate(e.target.value)}
          className="!w-44"
        />
      </FilterBar>
      <DayRegister
        date={date}
        canManage={me.permissions.includes('attendance.staff.manage')}
        onSaved={summary.reload}
      />
      <Panel
        className="mt-4"
        title={`Summary ${month.from} to ${month.to}`}
        description="Days on leave count neither for nor against."
        bodyClassName="p-0"
      >
        <AsyncContent state={summary}>
          {(data) => (
            <DataTable
              caption="Staff summary"
              rows={(data?.staff ?? []).map((s) => ({ ...s, id: s.staffId }))}
              columns={[
                { key: 'name', header: 'Name', cell: (s) => s.fullName },
                { key: 'p', header: 'Present', cell: (s) => s.counts.PRESENT ?? 0 },
                { key: 'l', header: 'Late', cell: (s) => s.counts.LATE ?? 0 },
                { key: 'a', header: 'Absent', cell: (s) => s.counts.ABSENT ?? 0 },
                { key: 'v', header: 'On leave', cell: (s) => s.onLeave },
                { key: 'r', header: 'Attendance', cell: (s) => percent(s.rate) },
              ]}
              empty={<p className="p-4 text-sm text-muted">Nothing recorded this month.</p>}
            />
          )}
        </AsyncContent>
      </Panel>
    </>
  );
}
