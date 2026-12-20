import { CloudOff } from 'lucide-react';
import { Button } from './Button.jsx';

/** Says plainly that the figures shown are a saved copy from an earlier time, not live data. */
export function StaleNotice({ asOf, onRetry }) {
  if (!asOf) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-ink"
    >
      <span className="flex items-center gap-2">
        <CloudOff className="size-4 shrink-0" aria-hidden="true" />
        Offline – showing the copy saved on this device at {new Date(asOf).toLocaleString()}. It may
        be out of date.
      </span>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
