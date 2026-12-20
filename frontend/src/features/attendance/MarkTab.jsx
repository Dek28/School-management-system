import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Dialog } from '../../components/ui/Dialog.jsx';
import { Input, Select } from '../../components/ui/Field.jsx';
import { FilterBar, Panel } from '../../components/ui/Panel.jsx';
import { EmptyState, LoadingBlock } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api } from '../../services/apiClient.js';
import { STUDENT_STATUS, today } from './common.js';
import { readRegister, saveRegister } from './localRegister.js';
import { dayOff } from '../timetable/localTimetable.js';
import { useTimetable } from '../timetable/useTimetable.js';

const SYNC_LABEL = {
  CONFIRMED: { tone: 'success', label: 'Synchronised' },
  PENDING: { tone: 'warning', label: 'Waiting to synchronise' },
  SYNCING: { tone: 'warning', label: 'Synchronising' },
  FAILED: { tone: 'warning', label: 'Will retry' },
  CONFLICTED: { tone: 'danger', label: 'Conflict – needs review' },
  REJECTED: { tone: 'danger', label: 'Not accepted' },
};

function History({ record, onClose }) {
  const [state, setState] = useState({ rows: null, error: '' });
  useEffect(() => {
    if (!record) return;
    setState({ rows: null, error: '' });
    api(`/attendance/records/${record.id}/history`)
      .then((r) => setState({ rows: r.data, error: '' }))
      .catch((err) => setState({ rows: [], error: err.message }));
  }, [record]);
  const text = (v) => (v ? STUDENT_STATUS[v.status]?.label : '');
  return (
    <Dialog open={Boolean(record)} onClose={onClose} title="Attendance history">
      {state.error && <Alert>{state.error}</Alert>}
      {!state.rows ? (
        <LoadingBlock rows={2} />
      ) : (
        <ul className="space-y-2 text-sm">
          {state.rows.map((h) => (
            <li key={h.at}>
              <span className="font-medium">
                {h.before ? `${text(h.before)} → ${text(h.after)}` : `Marked ${text(h.after)}`}
              </span>
              <span className="block text-xs text-muted">
                {h.by ?? 'Unknown'} · {new Date(h.at).toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

export function MarkTab({ setup }) {
  const { me } = useAuth();
  const { db, profile, syncNow } = useOffline();
  const can = (p) => me.permissions.includes(p);
  const [classId, setClassId] = useState('');
  const [date, setDate] = useState(today);
  const [session, setSession] = useState(0);
  const [rows, setRows] = useState(null);
  const [draft, setDraft] = useState({}); // enrollmentId → { status, remark } not yet saved
  const [message, setMessage] = useState({ kind: 'success', text: '' });
  const [history, setHistory] = useState(null);
  const { classes, settings } = setup;
  const selected = classId || classes[0]?.id || '';
  const canMark = can('attendance.mark');
  const online = !me.offlineSession;
  const calendar = useTimetable();
  const off = calendar && date ? dayOff(calendar, date) : null;

  useEffect(() => {
    setDraft({});
    setMessage({ kind: 'success', text: '' });
  }, [selected, date, session]);

  // Live: a sync that confirms or refuses a mark updates its row.
  useEffect(() => {
    if (!selected || !date) return undefined;
    setRows(null);
    const sub = liveQuery(() => readRegister(db, { classId: selected, date, session })).subscribe({
      next: setRows,
      error: (err) => setMessage({ kind: 'error', text: err.message }),
    });
    return () => sub.unsubscribe();
  }, [db, selected, date, session]);

  if (!classes.length) {
    return (
      <EmptyState title="No class lists on this device">
        Connect to the internet and synchronise to download your classes.
      </EmptyState>
    );
  }

  const valueOf = (r) => draft[r.enrollmentId] ?? r.record ?? { status: null, remark: '' };
  const set = (r, patch) =>
    setDraft((d) => {
      const base = d[r.enrollmentId] ?? r.record ?? { status: null, remark: '' };
      return {
        ...d,
        [r.enrollmentId]: { status: base.status, remark: base.remark ?? '', ...patch },
      };
    });
  const markRest = () => {
    for (const r of rows) if (!valueOf(r).status) set(r, { status: 'PRESENT' });
  };
  const unmarked = (rows ?? []).filter((r) => !valueOf(r).status).length;
  const dirty = Object.keys(draft).length > 0;

  async function save() {
    try {
      const marks = rows
        .filter((r) => valueOf(r).status)
        .map((r) => ({
          enrollmentId: r.enrollmentId,
          studentId: r.studentId,
          status: valueOf(r).status,
          remark: valueOf(r).remark,
        }));
      const n = await saveRegister(
        db,
        profile.deviceId,
        { classId: selected, date, session },
        marks,
      );
      setDraft({});
      setMessage({
        kind: 'success',
        text: n
          ? `Saved ${n} on this device. It is sent when there is a connection.`
          : 'Nothing changed.',
      });
    } catch (err) {
      setMessage({ kind: 'error', text: `Not saved: ${err.message}` });
    }
  }

  async function approve() {
    try {
      const res = await api(`/attendance/classes/${selected}/approve`, {
        method: 'POST',
        body: { date, session },
      });
      setMessage({ kind: 'success', text: `Approved ${res.data.approved} record(s).` });
      syncNow();
    } catch (err) {
      setMessage({ kind: 'error', text: err.message });
    }
  }

  return (
    <>
      <FilterBar>
        <Select
          aria-label="Class"
          value={selected}
          onChange={(e) => setClassId(e.target.value)}
          className="!w-48"
        >
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Input
          type="date"
          aria-label="Date"
          value={date}
          max={today()}
          onChange={(e) => e.target.value && setDate(e.target.value)}
          className="!w-44"
        />
        {settings.periodsPerDay > 0 && (
          <Select
            aria-label="Session"
            value={session}
            onChange={(e) => setSession(Number(e.target.value))}
            className="!w-36"
          >
            <option value={0}>Whole day</option>
            {Array.from({ length: settings.periodsPerDay }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                Period {i + 1}
              </option>
            ))}
          </Select>
        )}
      </FilterBar>
      {off && <Alert kind="info">Note: this date is {off}.</Alert>}
      {message.text && (
        <div className="mb-3">
          <Alert kind={message.kind}>{message.text}</Alert>
        </div>
      )}
      <Panel
        title="Register"
        description={
          rows ? `${rows.length} student(s), ${unmarked} not marked` : 'Reading this device…'
        }
        actions={
          <>
            {settings.approvalRequired && can('attendance.review') && online && (
              <Button size="sm" variant="secondary" onClick={approve}>
                Approve
              </Button>
            )}
            {canMark && (
              <>
                <Button size="sm" variant="secondary" onClick={markRest} disabled={!unmarked}>
                  Mark rest present
                </Button>
                <Button size="sm" onClick={save} disabled={!dirty || !profile}>
                  Save attendance
                </Button>
              </>
            )}
          </>
        }
        bodyClassName="p-0"
      >
        {!rows ? (
          <div className="p-4">
            <LoadingBlock />
          </div>
        ) : rows.length === 0 ? (
          <p className="p-4 text-sm text-muted">No students were in this class on that date.</p>
        ) : (
          <ul className="divide-y divide-line/60">
            {rows.map((r) => {
              const v = valueOf(r);
              const state = r.record && !draft[r.enrollmentId] && SYNC_LABEL[r.record._syncState];
              return (
                <li
                  key={r.enrollmentId}
                  aria-label={r.fullName}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2"
                >
                  <span className="min-w-40 flex-1 text-sm">
                    <span className="font-medium text-ink">{r.fullName}</span>
                    <span className="block text-xs text-muted">{r.admissionNo}</span>
                  </span>
                  <span role="group" aria-label={`Status of ${r.fullName}`} className="flex gap-1">
                    {Object.entries(STUDENT_STATUS).map(([key, s]) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={v.status === key}
                        aria-label={s.label}
                        title={s.label}
                        disabled={!canMark}
                        onClick={() => set(r, { status: key })}
                        className={`size-9 rounded-md border text-sm font-semibold ${
                          v.status === key
                            ? 'border-primary bg-primary text-white'
                            : 'border-line bg-card text-muted hover:text-ink'
                        }`}
                      >
                        {s.short}
                      </button>
                    ))}
                  </span>
                  <Input
                    aria-label={`Remark for ${r.fullName}`}
                    placeholder="Remark"
                    maxLength={300}
                    disabled={!canMark || !v.status}
                    value={v.remark ?? ''}
                    onChange={(e) => set(r, { remark: e.target.value })}
                    className="!w-44"
                  />
                  <span className="flex w-52 items-center gap-2">
                    {state && <StatusBadge tone={state.tone} label={state.label} />}
                    {r.record?.approved && <StatusBadge tone="neutral" label="Approved" />}
                    {online && r.record?._syncState === 'CONFIRMED' && (
                      <button
                        type="button"
                        className="text-xs text-primary hover:underline"
                        onClick={() => setHistory(r.record)}
                      >
                        History
                      </button>
                    )}
                  </span>
                  {r.error && <p className="w-full text-xs text-danger">{r.error}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <History record={history} onClose={() => setHistory(null)} />
    </>
  );
}
