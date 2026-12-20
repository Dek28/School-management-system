import { AlertTriangle, Inbox, RotateCw } from 'lucide-react';
import { Button } from './Button.jsx';

/** Grey placeholder block while data loads. */
export function Skeleton({ className = '' }) {
  return (
    <div
      className={`animate-pulse rounded bg-slate-200 motion-reduce:animate-none ${className}`}
      aria-hidden="true"
    />
  );
}

/** Card-shaped loading placeholder with an accessible status. */
export function LoadingBlock({ rows = 3, label = 'Loading' }) {
  return (
    <div role="status" aria-label={label} className="space-y-3">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={`h-4 ${i % 2 ? 'w-2/3' : 'w-full'}`} />
      ))}
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, children, action }) {
  return (
    <div className="flex flex-col items-center px-4 py-8 text-center">
      <Icon className="size-8 text-slate-300" aria-hidden="true" />
      <p className="mt-2 text-sm font-medium text-ink">{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = 'Could not load this' }) {
  return (
    <div role="alert" className="flex flex-col items-center px-4 py-8 text-center">
      <AlertTriangle className="size-8 text-danger" aria-hidden="true" />
      <p className="mt-2 text-sm font-medium text-ink">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-muted">{error?.message ?? 'Unknown error'}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" icon={RotateCw} className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Renders loading / error / children for a useApi() result. */
export function AsyncContent({ state, rows, children }) {
  if (state.loading && !state.data) return <LoadingBlock rows={rows} />;
  if (state.error && !state.data) return <ErrorState error={state.error} onRetry={state.reload} />;
  return children(state.data);
}
