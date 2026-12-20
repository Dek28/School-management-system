import { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, Pencil, RefreshCw, RotateCcw, Save, Trash2 } from 'lucide-react';
import { SYNC_STATES } from '@sms/shared';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { CONNECTIVITY, currentStatus, useConnectivity } from '../../offline/connectivity.js';
import { createRepository, unsyncedOperations } from '../../offline/repository.js';
import { discardOperation, retryFailed, SYNC_STATUS } from '../../offline/syncManager.js';
import { api } from '../../services/apiClient.js';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog.jsx';
import { FormField, Input } from '../../components/ui/Field.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import {
  CONFLICT_REASON,
  ENTITY_LABEL,
  OP_LABEL,
  Row,
  stateBadge,
  useLive,
  when,
} from './offlineUi.jsx';

const CONN_TEXT = {
  [CONNECTIVITY.ONLINE]: ['success', 'Online'],
  [CONNECTIVITY.OFFLINE]: ['neutral', 'Offline'],
  [CONNECTIVITY.SERVER_UNAVAILABLE]: ['danger', 'Server unavailable'],
  [CONNECTIVITY.AUTH_EXPIRED]: ['warning', 'Authentication expired'],
};
const SYNC_TEXT = {
  [SYNC_STATUS.IDLE]: ['neutral', 'Not synchronised yet'],
  [SYNC_STATUS.SYNCING]: ['warning', 'Synchronising'],
  [SYNC_STATUS.SYNC_COMPLETE]: ['success', 'Synchronisation completed'],
  [SYNC_STATUS.SYNC_FAILED]: ['danger', 'Synchronisation failed'],
  [SYNC_STATUS.CONFLICTS_PENDING]: ['danger', 'Conflicts requiring attention'],
};

function useCanSync() {
  const { me } = useAuth();
  const status = currentStatus(useConnectivity());
  return { status, canSync: !me.offlineSession && status === CONNECTIVITY.ONLINE };
}

function progressText(p) {
  if (!p) return null;
  if (p.phase === 'push') return `Sending changes: ${p.done} of ${p.total}`;
  return `Downloading: ${p.done} record${p.done === 1 ? '' : 's'} received`;
}

/** Connection, sync state and progress, counts, Sync now and Retry (brief §6.5). */
export function StatusPanel() {
  const { sync, syncNow, pendingCount, conflictCount, failedCount, profile, db } = useOffline();
  const { status, canSync } = useCanSync();
  const [conn, connLabel] = CONN_TEXT[status];
  const [syncTone, syncLabel] = SYNC_TEXT[sync.status];
  const syncing = sync.status === SYNC_STATUS.SYNCING;
  return (
    <Panel
      title="Connection and synchronisation"
      actions={
        <>
          {failedCount > 0 && (
            <Button
              size="sm"
              variant="secondary"
              icon={RotateCcw}
              disabled={!canSync || syncing}
              onClick={async () => {
                await retryFailed(db);
                syncNow();
              }}
            >
              Retry
            </Button>
          )}
          <Button size="sm" icon={RefreshCw} busy={syncing} disabled={!canSync} onClick={syncNow}>
            Synchronise now
          </Button>
        </>
      }
    >
      <dl className="divide-y divide-line">
        <Row label="Connection">
          <StatusBadge tone={conn} label={connLabel} />
        </Row>
        <Row label="Synchronisation">
          <StatusBadge tone={syncTone} label={syncLabel} />
        </Row>
        {syncing && sync.progress && (
          <Row label="Progress">
            <span role="status">{progressText(sync.progress)}</span>
          </Row>
        )}
        {sync.error && <Row label="Last error">{sync.error}</Row>}
        <Row label="Last successful synchronisation">
          {when(sync.lastSyncAt ?? profile?.lastSyncAt)}
        </Row>
        <Row label="Changes not yet on the server">{pendingCount}</Row>
        <Row label="Failed or rejected">{failedCount}</Row>
        <Row label="Conflicts">{conflictCount}</Row>
      </dl>
      <p className="mt-3 text-xs text-muted">
        Changes are sent automatically when the server can be reached: when the app starts, when the
        connection returns, when you come back to the app, and shortly after you save. Failed sends
        are retried with increasing waits; Retry sends them now.
      </p>
    </Panel>
  );
}

/** Every queued change with its state and error; rejected changes can be discarded. */
export function QueuePanel() {
  const { db } = useOffline();
  const ops = useLive(async () => (db ? unsyncedOperations(db) : []), [db], []);
  const [discard, setDiscard] = useState(null);
  const [busy, setBusy] = useState(false);
  return (
    <Panel
      title="Changes waiting for the server"
      description="Oldest first. A change is removed from this list once the server confirms it."
    >
      {ops.length === 0 ? (
        <p className="text-sm text-muted">
          Nothing waiting. Everything saved here is on the server.
        </p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {ops.map((o) => {
            const [tone, label] = stateBadge(o.status);
            return (
              <li key={o.opId} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="text-ink">
                    {OP_LABEL[o.opType] ?? o.opType}{' '}
                    {(ENTITY_LABEL[o.entityType] ?? o.entityType).toLowerCase()}
                  </span>
                  {o.payload?.text && (
                    <span className="block break-words text-xs text-muted">“{o.payload.text}”</span>
                  )}
                  <span className="block text-xs text-muted">
                    Saved {when(o.createdAtLocal)}
                    {o.retryCount
                      ? ` · ${o.retryCount} attempt${o.retryCount === 1 ? '' : 's'}`
                      : ''}
                    {o.status === SYNC_STATES.FAILED && o.nextRetryAt
                      ? ` · next try ${new Date(o.nextRetryAt).toLocaleTimeString()}`
                      : ''}
                  </span>
                  {o.lastError && o.status !== SYNC_STATES.PENDING && (
                    <span className="block text-xs text-danger-ink">{o.lastError}</span>
                  )}
                </span>
                <span className="flex items-center gap-2">
                  <StatusBadge tone={tone} label={label} />
                  {o.status === SYNC_STATES.REJECTED && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={Trash2}
                      onClick={() => setDiscard(o)}
                    >
                      Discard
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(discard)}
        onCancel={() => setDiscard(null)}
        busy={busy}
        danger
        title="Discard this change?"
        confirmLabel="Discard change"
        onConfirm={async () => {
          setBusy(true);
          try {
            await discardOperation(db, discard.opId);
            setDiscard(null);
          } finally {
            setBusy(false);
          }
        }}
      >
        The server refused it: {discard?.lastError}. The record goes back to the last version the
        server confirmed; later changes to the same record on this device are discarded with it.
      </ConfirmDialog>
    </Panel>
  );
}

function Fields({ record, keys }) {
  if (!record) return <p className="text-xs text-muted">Not available</p>;
  return (
    <dl className="space-y-1">
      {keys.map((k) => (
        <div key={k}>
          <dt className="text-xs text-muted">{k}</dt>
          <dd className="break-words text-ink">{String(record[k] ?? '—')}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Conflicts held for review, with the controls an authorised reviewer needs. */
export function ConflictsPanel() {
  const { db, syncNow, conflictCount } = useOffline();
  const { canSync } = useCanSync();
  const local = useLive(async () => (db ? db.conflicts.toArray() : []), [db], []);
  const students = useLive(async () => (db ? db.students.toArray() : []), [db], []);
  /** Which student and day an attendance conflict is about. */
  const subject = (c) => {
    const record = c.currentRecord ?? c.serverRecord;
    const s = record && students.find((x) => x.id === record.studentId);
    return record ? `${s ? `${s.firstName} ${s.lastName}` : 'A student'} on ${record.date}` : '';
  };
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [merge, setMerge] = useState(null);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    if (!canSync) return;
    try {
      const res = await api('/sync/conflicts?status=OPEN');
      setItems(res.data);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, [canSync]);
  useEffect(() => {
    load();
  }, [load, conflictCount]);

  const resolve = async (c, resolution, values) => {
    setBusy(`${c.id}:${resolution}`);
    setError('');
    try {
      await api(`/sync/conflicts/${c.id}/resolve`, {
        method: 'POST',
        body: {
          resolution,
          ...(resolution !== 'SERVER' && { currentVersion: c.currentRecord?.version }),
          ...(values && { values }),
        },
      });
      setMerge(null);
      await syncNow();
      await load();
    } catch (err) {
      setError(err.status === 409 ? `${err.message}. The list has been refreshed.` : err.message);
      await load();
    } finally {
      setBusy(null);
    }
  };

  const list = canSync ? (items ?? []) : local;
  return (
    <Panel
      title="Conflicts"
      description="Changes the server could not apply automatically. Nothing is overwritten until someone allowed to review chooses."
    >
      {error && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {error}
        </p>
      )}
      {!canSync && local.length > 0 && (
        <p className="mb-2 text-sm text-muted">Conflicts can be resolved when connected.</p>
      )}
      {list.length === 0 ? (
        <p className="text-sm text-muted">No conflicts.</p>
      ) : (
        <ul className="space-y-3">
          {list.map((c) => {
            const attendance = c.entityType === 'attendance';
            const keys = attendance
              ? ['status', 'remark']
              : Object.keys(c.clientPayload ?? {}).length
                ? Object.keys(c.clientPayload)
                : ['archivedAt'];
            return (
              <li key={c.id} className="rounded-md border border-line p-3 text-sm">
                <p className="font-medium text-ink">
                  {OP_LABEL[c.opType] ?? c.opType}{' '}
                  {(ENTITY_LABEL[c.entityType] ?? c.entityType).toLowerCase()}
                  {attendance && ` · ${subject(c)}`}
                  {c.submittedBy && !c.mine && (
                    <span className="font-normal text-muted"> · from {c.submittedBy}</span>
                  )}
                </p>
                <p className="text-xs text-muted">{CONFLICT_REASON[c.reason] ?? c.reason}</p>
                {canSync && (
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    <div>
                      <h4 className="mb-1 text-xs font-semibold text-muted uppercase">
                        {c.mine ? 'Your change' : 'Submitted change'}
                      </h4>
                      {c.opType === 'ARCHIVE' ? (
                        <p className="text-ink">Archive the record</p>
                      ) : (
                        <Fields record={c.clientPayload} keys={keys} />
                      )}
                    </div>
                    <div>
                      <h4 className="mb-1 text-xs font-semibold text-muted uppercase">
                        On the server now (version {c.currentRecord?.version ?? '—'})
                      </h4>
                      <Fields record={c.currentRecord} keys={keys} />
                    </div>
                  </div>
                )}
                {canSync && c.canResolve && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      busy={busy === `${c.id}:SERVER`}
                      disabled={Boolean(busy)}
                      onClick={() => resolve(c, 'SERVER')}
                    >
                      Keep server version
                    </Button>
                    <Button
                      size="sm"
                      busy={busy === `${c.id}:CLIENT`}
                      disabled={Boolean(busy) || !c.currentRecord}
                      onClick={() => resolve(c, 'CLIENT')}
                    >
                      {c.mine ? 'Use my change' : 'Apply submitted change'}
                    </Button>
                    {c.opType === 'UPDATE' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={Pencil}
                        disabled={Boolean(busy) || !c.currentRecord}
                        onClick={() => setMerge({ conflict: c, values: { ...c.clientPayload } })}
                      >
                        Edit and merge
                      </Button>
                    )}
                  </div>
                )}
                {canSync && !c.canResolve && (
                  <p className="mt-2 text-xs text-muted">Waiting for an authorised reviewer.</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Dialog
        open={Boolean(merge)}
        onClose={() => setMerge(null)}
        title="Merge the two versions"
        description="Edit the values to keep. They are applied over the current server version."
        footer={
          <>
            <Button variant="secondary" onClick={() => setMerge(null)}>
              Cancel
            </Button>
            <Button
              busy={busy === `${merge?.conflict.id}:MERGED`}
              onClick={() => resolve(merge.conflict, 'MERGED', merge.values)}
            >
              Save merged version
            </Button>
          </>
        }
      >
        {merge &&
          Object.keys(merge.values).map((k) => (
            <FormField key={k} label={k} className="mb-3">
              {(a11y) => (
                <Input
                  {...a11y}
                  value={merge.values[k] ?? ''}
                  onChange={(e) =>
                    setMerge((m) => ({ ...m, values: { ...m.values, [k]: e.target.value } }))
                  }
                />
              )}
            </FormField>
          ))}
      </Dialog>
    </Panel>
  );
}

const TEST_ENTITY = 'test.note';

/**
 * The sync engine's test entity: notes are saved on this device first (record + queued change in
 * one transaction), then sent to the server and shown on the author's other devices.
 */
export function NotesPanel() {
  const { db, profile } = useOffline();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [edit, setEdit] = useState(null);
  const repo = useMemo(
    () =>
      db && profile
        ? createRepository(db, {
            table: 'testRecords',
            entityType: TEST_ENTITY,
            deviceId: profile.deviceId,
          })
        : null,
    [db, profile],
  );
  const records = useLive(
    async () => (db ? await db.testRecords.orderBy('createdAtLocal').reverse().toArray() : []),
    [db],
    [],
  );

  const save = async (e) => {
    e.preventDefault();
    if (!text.trim()) {
      setError('Required');
      return;
    }
    setError('');
    try {
      await repo.create({ text: text.trim() });
      setText('');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Panel
      title="Test notes"
      description="A test record for the synchronisation engine. Saved on this device first, then sent to the server when connected."
    >
      <form onSubmit={save} className="flex flex-wrap items-start gap-2" noValidate>
        <FormField label="Note" error={error} className="min-w-0 flex-1">
          {(a11y) => (
            <Input
              {...a11y}
              value={text}
              maxLength={500}
              error={error}
              onChange={(e) => setText(e.target.value)}
              placeholder="e.g. Offline test from the staff room"
            />
          )}
        </FormField>
        <Button type="submit" icon={Save} className="mt-6" disabled={!repo}>
          Save on this device
        </Button>
      </form>
      {records.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No test notes on this device.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line text-sm">
          {records.map((r) => {
            const [tone, label] = stateBadge(r._syncState);
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span
                    className={`block break-words ${r.archivedAt ? 'text-muted line-through' : 'text-ink'}`}
                  >
                    {r.text}
                  </span>
                  <span className="text-xs text-muted">
                    Saved {when(r.createdAtLocal)}
                    {r.version ? ` · version ${r.version}` : ''}
                    {r.archivedAt ? ' · archived' : ''}
                  </span>
                </span>
                <span className="flex items-center gap-1">
                  <StatusBadge tone={tone} label={label} />
                  {!r.archivedAt && repo && (
                    <>
                      <IconButton
                        icon={Pencil}
                        label={`Edit note: ${r.text}`}
                        onClick={() => setEdit({ id: r.id, text: r.text })}
                      />
                      <IconButton
                        icon={Archive}
                        label={`Archive note: ${r.text}`}
                        onClick={() => repo.archive(r.id)}
                      />
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <Dialog
        open={Boolean(edit)}
        onClose={() => setEdit(null)}
        title="Edit note"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEdit(null)}>
              Cancel
            </Button>
            <Button
              disabled={!edit?.text.trim()}
              onClick={async () => {
                await repo.update({ id: edit.id, text: edit.text.trim() });
                setEdit(null);
              }}
            >
              Save on this device
            </Button>
          </>
        }
      >
        {edit && (
          <FormField label="Note">
            {(a11y) => (
              <Input
                {...a11y}
                value={edit.text}
                maxLength={500}
                onChange={(e) => setEdit((x) => ({ ...x, text: e.target.value }))}
              />
            )}
          </FormField>
        )}
      </Dialog>
    </Panel>
  );
}
