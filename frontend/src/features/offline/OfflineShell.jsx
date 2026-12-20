import { useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, CloudOff, Download, HardDrive, WifiOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { currentStatus, CONNECTIVITY, useConnectivity } from '../../offline/connectivity.js';
import { exportUnsynced } from '../../offline/repository.js';
import { Button } from '../../components/ui/Button.jsx';
import { Dialog } from '../../components/ui/Dialog.jsx';
import { EmptyState } from '../../components/ui/States.jsx';

const BLOCKED = {
  NEVER_SIGNED_IN: {
    title: 'Sign in once while connected',
    body: 'This device has not been used online yet, so there is nothing it may open offline. Connect to the internet and sign in; after that the app can open here without a connection.',
  },
  EXPIRED: {
    title: 'Offline access has expired',
    body: 'Offline use is allowed for a limited time after the last online sign-in. Connect to the internet to continue. Changes saved on this device are kept and will be sent after you sign in.',
  },
  REVOKED: {
    title: 'This device was removed',
    body: 'Offline access for this device was withdrawn. Connect to the internet and sign in again.',
  },
  SIGNED_OUT: {
    title: 'You are signed out',
    body: 'Signing in needs a connection to the server. Connect to the internet and try again.',
  },
};

/** Full-page screen when the server is unreachable and this device may not open offline. */
export function OfflineBlocked() {
  const { reason, retry } = useAuth();
  const [busy, setBusy] = useState(false);
  const text = BLOCKED[reason] ?? BLOCKED.NEVER_SIGNED_IN;
  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center px-4">
      <section className="w-full rounded-lg border border-line bg-card p-6 shadow-sm" role="alert">
        <WifiOff className="size-8 text-muted" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-semibold text-ink">{text.title}</h1>
        <p className="mt-2 text-sm text-slate-600">{text.body}</p>
        <p className="mt-2 text-sm text-slate-600">The server cannot be reached right now.</p>
        <Button
          className="mt-4"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await retry();
            } finally {
              setBusy(false);
            }
          }}
        >
          Try again
        </Button>
      </section>
    </main>
  );
}

/** True when the page cannot work: an offline session, or the server is not reachable now. */
export function useNeedsConnection() {
  const { me } = useAuth();
  const status = currentStatus(useConnectivity());
  return (
    Boolean(me?.offlineSession) ||
    status === CONNECTIVITY.OFFLINE ||
    status === CONNECTIVITY.SERVER_UNAVAILABLE
  );
}

/** Pages that only make sense live (user admin, audit, platform) say so instead of failing. */
export function RequireOnline({ children }) {
  const blocked = useNeedsConnection();
  if (!blocked) return children;
  return (
    <EmptyState
      icon={CloudOff}
      title="This page needs a connection"
      action={
        <Link to="/offline" className="text-sm font-medium text-primary hover:underline">
          Offline and sync
        </Link>
      }
    >
      It shows live information from the server and is not saved on this device. It will work again
      once the connection is back.
    </EmptyState>
  );
}

export function downloadJson(data, filename) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportToFile(db, profile) {
  const data = await exportUnsynced(db, { profile });
  const stamp = data.exportedAt.slice(0, 19).replace(/[:T]/g, '-');
  downloadJson(data, `unsynchronised-changes-${stamp}.json`);
  return data;
}

/**
 * Controlled sign-out (brief §5.6). With nothing unsynchronised the local copy is erased. With
 * pending changes the user chooses: export them, keep them on this device, or erase them.
 */
export function SignOutDialog({ open, onClose }) {
  const { logout } = useAuth();
  const { db, profile, pendingCount } = useOffline();
  const [busy, setBusy] = useState(null);
  const [exported, setExported] = useState(false);

  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      title="Sign out with unsynchronised changes?"
      description={`${pendingCount} change${pendingCount === 1 ? '' : 's'} on this device ${pendingCount === 1 ? 'has' : 'have'} not reached the server yet.`}
      footer={
        <Button variant="secondary" onClick={onClose} disabled={Boolean(busy)}>
          Cancel
        </Button>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="flex gap-2 rounded-md bg-warning/10 p-3 text-warning-ink">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Browser storage is not a backup. Erased changes cannot be recovered.
        </p>
        <Button
          variant="secondary"
          icon={Download}
          className="w-full justify-center"
          busy={busy === 'export'}
          disabled={!db}
          onClick={() =>
            run('export', async () => {
              await exportToFile(db, profile);
              setExported(true);
            })
          }
        >
          {exported ? 'Exported – download again' : 'Export changes to a file'}
        </Button>
        <Button
          icon={HardDrive}
          className="w-full justify-center"
          busy={busy === 'keep'}
          disabled={Boolean(busy)}
          onClick={() => run('keep', () => logout({ eraseLocal: false }))}
        >
          Sign out, keep changes on this device
        </Button>
        <p className="text-xs text-muted">
          They are sent after the next online sign-in by the same user on this browser.
        </p>
        <Button
          variant="danger"
          className="w-full justify-center"
          busy={busy === 'erase'}
          disabled={Boolean(busy)}
          onClick={() => run('erase', () => logout({ eraseLocal: true }))}
        >
          Erase changes and sign out
        </Button>
      </div>
    </Dialog>
  );
}

/** Banners above the page: offline-session limits and storage pressure. */
export function OfflineBanners() {
  const { me } = useAuth();
  const { storage } = useOffline();
  return (
    <>
      {me.offlineSession && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-line bg-slate-100 px-3 py-2 text-sm text-ink print:hidden"
        >
          <CloudOff className="size-4 shrink-0 text-muted" aria-hidden="true" />
          Working offline with data saved on this device. Offline access ends{' '}
          {new Date(me.offlineGrantExpiresAt).toLocaleString()}.{' '}
          <Link to="/offline" className="font-medium text-primary hover:underline">
            Details
          </Link>
        </div>
      )}
      {storage?.level && storage.level !== 'ok' && (
        <div
          role="alert"
          className="mb-4 flex items-center gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger-ink print:hidden"
        >
          <HardDrive className="size-4 shrink-0" aria-hidden="true" />
          {storage.level === 'block'
            ? 'Device storage is almost full. New downloads are paused; synchronise pending changes now.'
            : 'Device storage is running low. Synchronise pending changes and free up space.'}{' '}
          <Link to="/offline" className="font-medium underline">
            Storage details
          </Link>
        </div>
      )}
    </>
  );
}
