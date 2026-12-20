import { useState, useSyncExternalStore } from 'react';
import { CheckCircle2, Download, X } from 'lucide-react';
import { Button, IconButton } from '../components/ui/Button.jsx';
import { isSyncInFlight } from '../offline/syncManager.js';
import { dismissOfflineReady, getSwState, subscribeSw, updateNow } from './serviceWorker.js';

/** "Update available" and "Ready to work offline" notices from the service worker. */
export function UpdatePrompt() {
  const sw = useSyncExternalStore(subscribeSw, getSwState, getSwState);
  const [waiting, setWaiting] = useState(false);

  if (sw.needRefresh) {
    return (
      <div
        role="status"
        className="fixed inset-x-3 bottom-3 z-50 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-card p-3 text-sm shadow-lg sm:inset-x-auto sm:end-4 sm:w-96 print:hidden"
      >
        <span className="flex items-center gap-2">
          <Download className="size-4 text-primary" aria-hidden="true" />
          {waiting
            ? 'Finishing synchronisation first. Try again in a moment.'
            : 'A new version of the app is available.'}
        </span>
        <Button
          size="sm"
          onClick={() => setWaiting(!updateNow({ canUpdate: () => !isSyncInFlight() }))}
        >
          Reload to update
        </Button>
      </div>
    );
  }
  if (sw.offlineReady) {
    return (
      <div
        role="status"
        className="fixed inset-x-3 bottom-3 z-50 flex items-center justify-between gap-3 rounded-lg border border-line bg-card p-3 text-sm shadow-lg sm:inset-x-auto sm:end-4 sm:w-96 print:hidden"
      >
        <span className="flex items-center gap-2">
          <CheckCircle2 className="size-4 text-success-ink" aria-hidden="true" />
          The app is saved on this device and can open without internet.
        </span>
        <IconButton icon={X} label="Dismiss" onClick={dismissOfflineReady} />
      </div>
    );
  }
  return null;
}
