import { SYNC_STATES } from '@sms/shared';
import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { createRepository } from '../../offline/repository.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Input } from '../../components/ui/Field.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { StudentPicker, Table, useAction, useStudents } from '../finance/common.jsx';

const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

/** The copy list and this device's unsettled records, from its local database. */
function useLocal() {
  const { db } = useOffline();
  const [state, setState] = useState({ copies: [], records: [] });
  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(async () => {
      const [copies, records, ops] = await Promise.all([
        db.libraryCopies.toArray(),
        db.libraryCirculation.toArray(),
        db.outbox.where('entityType').equals('library.circulation').toArray(),
      ]);
      const errors = new Map(ops.filter((o) => o.lastError).map((o) => [o.entityId, o.lastError]));
      return {
        copies,
        records: records
          .map((r) => ({ ...r, error: errors.get(r.id) }))
          .sort((a, b) => (b.createdAtLocal ?? 0) - (a.createdAtLocal ?? 0)),
      };
    }).subscribe({ next: setState, error: () => {} });
    return () => sub.unsubscribe();
  }, [db]);
  return state;
}

/** Without a connection: record what happened; the server checks it later. */
function OfflineDesk() {
  const { db, profile, syncNow } = useOffline();
  const students = useStudents();
  const { copies, records } = useLocal();
  const [code, setCode] = useState('');
  const [studentId, setStudentId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const copy = copies.find((c) => c.barcode === code.trim() || c.accessionNumber === code.trim());

  async function record(type) {
    setError('');
    setNotice('');
    if (!copy) return setError('No copy with that number is on this device');
    if (type === 'LOAN' && !studentId) return setError('Choose a student');
    const waiting = records.find(
      (r) => r.copyId === copy.id && r._syncState !== SYNC_STATES.CONFIRMED,
    );
    const lastType = waiting?.type;
    if (type === 'LOAN' && (lastType === 'LOAN' || (!lastType && copy.status !== 'AVAILABLE'))) {
      return setError('This copy is not on the shelf according to this device');
    }
    const repo = createRepository(db, {
      table: 'libraryCirculation',
      entityType: 'library.circulation',
      deviceId: profile.deviceId,
    });
    await repo.create({
      id: crypto.randomUUID(),
      type,
      copyId: copy.id,
      studentId: type === 'LOAN' ? studentId : null,
      onDate: today(),
    });
    setCode('');
    setStudentId('');
    setNotice('Recorded on this device only. The server has NOT checked it yet.');
    syncNow();
    return undefined;
  }

  const titleOf = (id) => copies.find((c) => c.id === id)?.title ?? 'Unknown copy';
  return (
    <div className="space-y-3">
      <Panel
        title="Lend or return without a connection"
        description="Provisional. If two devices lend the same copy, the librarian reconciles it."
      >
        <div className="space-y-3">
          <FormField label="Barcode or accession number">
            {(a) => <Input {...a} value={code} onChange={(e) => setCode(e.target.value)} />}
          </FormField>
          {copy && (
            <p className="text-sm">
              {copy.title} · {copy.status === 'AVAILABLE' ? 'on the shelf' : 'on loan'} at last
              download
            </p>
          )}
          <StudentPicker students={students} value={studentId} onChange={setStudentId} />
          {error && <Alert>{error}</Alert>}
          {notice && <Alert kind="success">{notice}</Alert>}
          <div className="flex gap-2">
            <Button onClick={() => record('LOAN')}>Record loan</Button>
            <Button variant="secondary" onClick={() => record('RETURN')}>
              Record return
            </Button>
          </div>
        </div>
      </Panel>
      <Panel title="Recorded on this device" bodyClassName="p-0">
        <Table
          head={[{ label: 'Book' }, { label: 'Action' }, { label: 'State' }]}
          rows={records.map((r) => ({
            key: r.id,
            cells: [
              titleOf(r.copyId),
              r.type === 'LOAN' ? 'Loan' : 'Return',
              r._syncState !== SYNC_STATES.CONFIRMED ? (
                <span key="s">
                  <StatusBadge tone="warning" label="Waiting to send" />
                  {r.error && <span className="block text-xs text-danger">{r.error}</span>}
                </span>
              ) : (
                <span key="s">
                  {r.status === 'NEEDS_REVIEW' ? (
                    <StatusBadge tone="danger" label="Held for review" />
                  ) : (
                    <StatusBadge
                      tone="success"
                      label={r.status === 'DISMISSED' ? 'Dismissed' : 'Accepted'}
                    />
                  )}
                  {r.problem && <span className="block text-xs text-muted">{r.problem}</span>}
                </span>
              ),
            ],
          }))}
        />
      </Panel>
    </div>
  );
}

/** Staff may borrow too, so online the borrower is searched on the server. */
function BorrowerSearch({ value, onChange }) {
  const [q, setQ] = useState('');
  const found = useApi(
    q.trim().length >= 2 ? `/library/borrowers?q=${encodeURIComponent(q.trim())}` : null,
  );
  return (
    <div>
      <FormField label="Borrower name">
        {(a) => (
          <Input
            {...a}
            value={value ? value.name : q}
            onChange={(e) => {
              onChange(null);
              setQ(e.target.value);
            }}
          />
        )}
      </FormField>
      {!value && found.data && (
        <ul className="mt-1 rounded-md border border-line text-sm">
          {found.data.length === 0 && <li className="px-3 py-1 text-muted">Nobody found</li>}
          {found.data.map((b) => (
            <li key={b.studentId ?? b.membershipId}>
              <button
                type="button"
                className="w-full px-3 py-1 text-start hover:bg-page"
                onClick={() => {
                  setQ('');
                  onChange(b);
                }}
              >
                {b.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const borrowerKey = (b) =>
  b.studentId ? { studentId: b.studentId } : { membershipId: b.membershipId };

function OnlineDesk() {
  const [filter, setFilter] = useState('OPEN');
  const loans = useApi(`/library/loans?status=${filter}`);
  const held = useApi('/library/circulation');
  const action = useAction(loans.reload, held.reload);
  const [code, setCode] = useState('');
  const [borrower, setBorrower] = useState(null);
  const [notice, setNotice] = useState('');

  const run = (path, body, message) => {
    setNotice('');
    return action
      .run(path, { method: 'POST', body })
      .then(() => setNotice(message))
      .catch((err) => action.setError(err.message));
  };

  async function lend(e) {
    e.preventDefault();
    action.setError('');
    setNotice('');
    if (!code.trim() || !borrower) return action.setError('Enter the copy and choose a borrower');
    try {
      const { data } = await api(`/library/copies/lookup?code=${encodeURIComponent(code.trim())}`);
      await action.run('/library/loans', {
        method: 'POST',
        body: { copyId: data.id, ...borrowerKey(borrower) },
      });
      setNotice(`Lent ${data.title} to ${borrower.name}.`);
      setCode('');
      setBorrower(null);
    } catch (err) {
      action.setError(err.message);
    }
    return undefined;
  }

  const reserve = async () => {
    action.setError('');
    setNotice('');
    if (!code.trim() || !borrower)
      return action.setError('Enter a copy of the title and a borrower');
    try {
      const { data } = await api(`/library/copies/lookup?code=${encodeURIComponent(code.trim())}`);
      await run(
        '/library/reservations',
        { bookId: data.bookId, ...borrowerKey(borrower) },
        `${borrower.name} is in the queue for ${data.title}.`,
      );
    } catch (err) {
      action.setError(err.message);
    }
    return undefined;
  };

  const version = (l) => ({ version: l.version });
  return (
    <div className="space-y-3">
      {action.error && <Alert>{action.error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      <Panel title="Lend a book">
        <form onSubmit={lend} className="grid gap-3 sm:grid-cols-2">
          <FormField label="Barcode or accession number">
            {(a) => <Input {...a} value={code} onChange={(e) => setCode(e.target.value)} />}
          </FormField>
          <BorrowerSearch value={borrower} onChange={setBorrower} />
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" disabled={action.busy}>
              Lend
            </Button>
            <Button type="button" variant="secondary" onClick={reserve}>
              Reserve this title
            </Button>
          </div>
        </form>
      </Panel>
      {held.data?.length > 0 && (
        <Panel
          title="To reconcile"
          description="Recorded offline and not applied. Fix the cause, then apply, or dismiss."
          bodyClassName="p-0"
        >
          <Table
            head={[{ label: 'Book' }, { label: 'Record' }, { label: 'Problem' }, { label: '' }]}
            rows={held.data.map((r) => ({
              key: r.id,
              cells: [
                `${r.title} (${r.accessionNumber})`,
                `${r.type === 'LOAN' ? 'Loan to' : 'Return'} ${r.borrower ?? ''} on ${r.onDate}`,
                r.problem,
                <span key="a" className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() =>
                      run(`/library/circulation/${r.id}/apply`, version(r), 'Applied.')
                    }
                  >
                    Apply
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      run(`/library/circulation/${r.id}/dismiss`, version(r), 'Dismissed.')
                    }
                  >
                    Dismiss
                  </Button>
                </span>,
              ],
            }))}
          />
        </Panel>
      )}
      <Panel
        title="Loans"
        bodyClassName="p-0"
        actions={['OPEN', 'OVERDUE', 'RETURNED', 'LOST'].map((s) => (
          <Button
            key={s}
            size="sm"
            variant={filter === s ? 'primary' : 'secondary'}
            onClick={() => setFilter(s)}
          >
            {s.charAt(0) + s.slice(1).toLowerCase()}
          </Button>
        ))}
      >
        <Table
          head={[{ label: 'Book' }, { label: 'Borrower' }, { label: 'Due' }, { label: '' }]}
          rows={(loans.data ?? []).map((l) => ({
            key: l.id,
            cells: [
              `${l.title} (${l.accessionNumber})`,
              l.borrower,
              <span key="d">
                {l.dueOn} {l.overdue && <StatusBadge tone="danger" label="Overdue" />}
              </span>,
              l.status === 'OPEN' ? (
                <span key="a" className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() =>
                      run(`/library/loans/${l.id}/return`, version(l), `${l.title} returned.`)
                    }
                  >
                    Return
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      run(
                        `/library/loans/${l.id}/return`,
                        { ...version(l), damaged: true },
                        `${l.title} returned damaged. Add a fee under Fines if needed.`,
                      )
                    }
                  >
                    Returned damaged
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => run(`/library/loans/${l.id}/renew`, version(l), 'Renewed.')}
                  >
                    Renew
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      window.confirm(`Record ${l.title} as lost and charge for it?`) &&
                      run(`/library/loans/${l.id}/lost`, version(l), 'Recorded as lost.')
                    }
                  >
                    Lost
                  </Button>
                </span>
              ) : (
                l.status.toLowerCase()
              ),
            ],
          }))}
        />
      </Panel>
    </div>
  );
}

export function Desk() {
  const { me } = useAuth();
  return me.offlineSession ? <OfflineDesk /> : <OnlineDesk />;
}
