import { useCallback, useEffect, useState } from 'react';
import { Download, HardDrive, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { localCounts } from '../../offline/repository.js';
import { DATA_STORES } from '../../offline/schoolDb.js';
import { formatBytes, requestPersistence } from '../../offline/storage.js';
import { updateProfile } from '../../offline/deviceDb.js';
import { api } from '../../services/apiClient.js';
import { Button } from '../../components/ui/Button.jsx';
import { ConfirmDialog } from '../../components/ui/Dialog.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { EmptyState } from '../../components/ui/States.jsx';
import { exportToFile, useNeedsConnection } from './OfflineShell.jsx';
import { Row, useLive, when } from './offlineUi.jsx';
import { ConflictsPanel, NotesPanel, QueuePanel, StatusPanel } from './SyncPanels.jsx';

function DevicePanel() {
  const { me } = useAuth();
  const { profile } = useOffline();
  const needsConnection = useNeedsConnection();
  const [devices, setDevices] = useState(null);
  const [error, setError] = useState('');
  const [revoke, setRevoke] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (needsConnection || !profile) return;
    try {
      const res = await api('/sync/devices', { headers: { 'X-Device-Id': profile.deviceId } });
      setDevices(res.data);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, [needsConnection, profile]);
  useEffect(() => {
    load();
  }, [load]);

  const doRevoke = async () => {
    setBusy(true);
    try {
      await api(`/sync/devices/${revoke.id}`, { method: 'DELETE' });
      if (revoke.id === profile?.deviceId) {
        await updateProfile(profile.schoolId, profile.userId, { revoked: true, grant: null });
      }
      setRevoke(null);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="This device and offline access">
      <dl className="divide-y divide-line">
        <Row label="Offline access until">
          {profile?.grant ? when(profile.grant.expiresAt) : 'Not granted yet'}
        </Row>
        <Row label="Offline access period">
          {profile?.grant ? `${profile.grant.offlineDays} days after the last online contact` : '—'}
        </Row>
        <Row label="Device id">
          <code className="text-xs break-all">{profile?.deviceId ?? '—'}</code>
        </Row>
      </dl>
      <p className="mt-3 text-xs text-muted">
        No password is stored on this device. Offline access is a time-limited permission issued by
        the server at an online sign-in. If an administrator removes a user or this device, it takes
        effect the next time the device reaches the server; until then the device can open data it
        already holds, for at most the period above.
      </p>
      {me.offlineSession ? null : (
        <div className="mt-4">
          <h3 className="text-xs font-semibold text-muted uppercase">Your registered devices</h3>
          {error && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          )}
          {devices && (
            <ul className="mt-2 divide-y divide-line text-sm">
              {devices.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium text-ink">{d.label ?? 'Unnamed device'}</span>
                    {d.current && <span className="ms-2 text-xs text-muted">(this device)</span>}
                    <span className="block text-xs text-muted">
                      Last seen {when(d.lastSeenAt)}
                      {d.revokedAt ? ` · removed ${when(d.revokedAt)}` : ''}
                    </span>
                  </span>
                  {!d.revokedAt && (
                    <Button variant="secondary" size="sm" onClick={() => setRevoke(d)}>
                      Remove
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ConfirmDialog
        open={Boolean(revoke)}
        onCancel={() => setRevoke(null)}
        onConfirm={doRevoke}
        busy={busy}
        danger
        title="Remove offline access?"
        confirmLabel="Remove device"
      >
        {revoke?.current
          ? 'This device will no longer open offline. You stay signed in while connected.'
          : 'That device will lose offline access the next time it reaches the server.'}
      </ConfirmDialog>
    </Panel>
  );
}

function StoragePanel() {
  const { storage, refreshStorage, profile, reloadProfile } = useOffline();
  const [asking, setAsking] = useState(false);
  const pct = storage?.ratio != null ? Math.round(storage.ratio * 1000) / 10 : null;
  const persisted = profile?.persisted;
  return (
    <Panel title="Storage on this device">
      <dl className="divide-y divide-line">
        <Row label="Protected from automatic clearing">
          {persisted === true ? 'Yes' : persisted === false ? 'No' : 'Not supported or not asked'}
        </Row>
        <Row label="Used">
          {storage?.supported
            ? `${formatBytes(storage.usage)} of ${formatBytes(storage.quota)} (${pct}%)`
            : 'Not reported by this browser'}
        </Row>
      </dl>
      {storage?.supported && (
        <div
          className="mt-2 h-2 overflow-hidden rounded bg-slate-100"
          role="meter"
          aria-label="Storage used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct ?? 0}
        >
          <div
            className={`h-full rounded ${storage.level === 'ok' ? 'bg-primary' : 'bg-danger'}`}
            style={{ width: `${Math.max(pct ?? 0, 1)}%` }}
          />
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {persisted !== true && (
          <Button
            variant="secondary"
            size="sm"
            icon={HardDrive}
            busy={asking}
            onClick={async () => {
              setAsking(true);
              const result = await requestPersistence();
              await updateProfile(profile.schoolId, profile.userId, { persisted: result });
              await reloadProfile();
              await refreshStorage();
              setAsking(false);
            }}
          >
            Ask the browser to keep this data
          </Button>
        )}
      </div>
      <p className="mt-3 text-xs text-muted">
        The browser may still clear this data (for example when the disk is full or site data is
        cleared). It is a working copy, not a backup: only changes confirmed by the server are safe.
      </p>
    </Panel>
  );
}

function LocalDataPanel() {
  const { me, logout } = useAuth();
  const { db, profile, pendingCount } = useOffline();
  const counts = useLive(async () => (db ? localCounts(db, DATA_STORES) : null), [db], null);
  const [erase, setErase] = useState(false);
  const [busy, setBusy] = useState(false);
  const nonEmpty = counts ? Object.entries(counts).filter(([, n]) => n > 0) : [];

  return (
    <Panel
      title="Data on this device"
      actions={
        <Button
          variant="secondary"
          size="sm"
          icon={Download}
          disabled={!db || pendingCount === 0}
          onClick={() => exportToFile(db, profile)}
        >
          Export unsynchronised changes
        </Button>
      }
    >
      {nonEmpty.length === 0 ? (
        <p className="text-sm text-muted">Nothing saved on this device yet.</p>
      ) : (
        <dl className="divide-y divide-line">
          {nonEmpty.map(([store, n]) => (
            <Row key={store} label={store}>
              {n}
            </Row>
          ))}
        </dl>
      )}
      <div className="mt-4 border-t border-line pt-4">
        <Button
          variant="danger"
          size="sm"
          icon={Trash2}
          disabled={!db}
          onClick={() => setErase(true)}
        >
          Erase data on this device and sign out
        </Button>
      </div>
      <ConfirmDialog
        open={erase}
        onCancel={() => setErase(false)}
        busy={busy}
        danger
        title="Erase this device's copy?"
        confirmLabel="Erase and sign out"
        onConfirm={async () => {
          setBusy(true);
          try {
            await logout({ eraseLocal: true });
          } finally {
            setBusy(false);
          }
        }}
      >
        {pendingCount > 0
          ? `${pendingCount} change${pendingCount === 1 ? '' : 's'} not yet on the server will be lost. Export them first if you need them.`
          : 'Everything saved for this school on this device is removed. Data on the server is not affected.'}
        {me.offlineSession && ' You will need a connection to sign in again.'}
      </ConfirmDialog>
    </Panel>
  );
}

export function OfflinePage() {
  const { enabled } = useOffline();
  if (!enabled) {
    return (
      <EmptyState title="Offline use needs a school">
        Choose a school first. Offline data is kept per school and per user.
      </EmptyState>
    );
  }
  return (
    <>
      <PageHeader
        title="Offline and sync"
        description="Synchronisation with the server, what this device holds, and how long it may work offline."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <StatusPanel />
        <DevicePanel />
        <QueuePanel />
        <ConflictsPanel />
        <NotesPanel />
        <StoragePanel />
        <div className="lg:col-span-2">
          <LocalDataPanel />
        </div>
      </div>
    </>
  );
}
