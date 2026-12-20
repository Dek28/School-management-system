import { ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState, ErrorState, Skeleton } from './States.jsx';

/**
 * Table with built-in loading, error and empty states.
 * columns: [{ key, header, cell?: (row) => node, className?, hideBelow?: 'sm'|'md'|'lg' }]
 * On narrow screens low-priority columns hide (hideBelow) instead of forcing sideways scrolling.
 */
const HIDE = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' };

export function DataTable({
  columns,
  rows,
  rowKey = (r) => r.id,
  loading,
  error,
  onRetry,
  empty,
  caption,
  onRowClick,
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr className="border-b border-line text-start text-xs font-medium uppercase tracking-wide text-muted">
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={`px-4 py-2 text-start font-medium ${HIDE[c.hideBelow] ?? ''} ${c.className ?? ''}`}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading && !rows?.length
            ? Array.from({ length: 4 }, (_, i) => (
                <tr key={i} className="border-b border-line/60">
                  {columns.map((c) => (
                    <td key={c.key} className={`px-4 py-3 ${HIDE[c.hideBelow] ?? ''}`}>
                      <Skeleton className="h-4 w-3/4" />
                    </td>
                  ))}
                </tr>
              ))
            : rows?.map((row) => (
                <tr
                  key={rowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={`border-b border-line/60 last:border-0 ${onRowClick ? 'cursor-pointer hover:bg-surface' : ''}`}
                >
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={`px-4 py-3 align-middle ${HIDE[c.hideBelow] ?? ''} ${c.className ?? ''}`}
                    >
                      {c.cell ? c.cell(row) : row[c.key]}
                    </td>
                  ))}
                </tr>
              ))}
        </tbody>
      </table>
      {loading && !rows?.length && (
        <span role="status" className="sr-only">
          Loading
        </span>
      )}
      {error && !loading && <ErrorState error={error} onRetry={onRetry} />}
      {!error &&
        !loading &&
        rows?.length === 0 &&
        (empty ?? <EmptyState title="Nothing here yet" />)}
    </div>
  );
}

/** "1–25 of 80" with previous/next buttons. */
export function Pagination({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const btn =
    'inline-flex size-8 items-center justify-center rounded-md border border-line bg-card text-ink hover:bg-surface disabled:cursor-not-allowed disabled:text-slate-300';
  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-between gap-4 px-4 py-3 text-sm text-muted"
    >
      <span aria-live="polite">
        {from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={btn}
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
        </button>
        <span>
          Page {page} of {pages}
        </span>
        <button
          type="button"
          className={btn}
          aria-label="Next page"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
