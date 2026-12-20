/** White card section with an optional title row and actions. */
export function Panel({
  title,
  description,
  actions,
  children,
  className = '',
  bodyClassName = 'p-4',
}) {
  return (
    <section className={`rounded-lg border border-line bg-card shadow-xs ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
          <div>
            {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/** Page title row; actions sit at the end (right in LTR, left in RTL). */
export function PageHeader({ title, description, actions }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3 print:mb-3">
      <div>
        <h1 className="text-xl font-semibold text-ink">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-slate-600">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div>}
    </div>
  );
}

/** One row of filters above the content they scope (data-viz rule: never inside a card). */
export function FilterBar({ children }) {
  return <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">{children}</div>;
}

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
export const formatCount = (n) => (Math.abs(n) < 10_000 ? n.toLocaleString() : compact.format(n));

/**
 * KPI tile: label, value, optional sub-text and icon. `value` must be a real number from the API;
 * callers hide the tile when the data does not exist yet rather than passing 0.
 */
export function StatCard({ label, value, hint, icon: Icon, tone = 'primary' }) {
  const toneCls = {
    primary: 'bg-primary/10 text-primary',
    success: 'bg-success/10 text-success',
    warning: 'bg-warning/10 text-warning',
    danger: 'bg-danger/10 text-danger',
  }[tone];
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-line bg-card p-4 shadow-xs">
      <div className="min-w-0">
        <p className="text-xs leading-4 font-medium text-muted">{label}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">
          {typeof value === 'number' ? formatCount(value) : value}
        </p>
        {hint && <p className="mt-0.5 truncate text-xs text-muted">{hint}</p>}
      </div>
      {Icon && (
        <span className={`rounded-md p-2 ${toneCls}`}>
          <Icon className="size-5" aria-hidden="true" />
        </span>
      )}
    </div>
  );
}

/**
 * Print wrapper: shows a school/report header and timestamp only on paper and hides app chrome
 * (sidebar, top bar, buttons) through the `print:` utilities used across the shell.
 */
export function PrintLayout({ title, schoolName, children }) {
  return (
    <div>
      <div className="mb-4 hidden border-b border-ink pb-2 print:block">
        <p className="text-lg font-semibold">{schoolName}</p>
        <p className="text-sm">
          {title} · printed {new Date().toLocaleString()}
        </p>
      </div>
      {children}
    </div>
  );
}
