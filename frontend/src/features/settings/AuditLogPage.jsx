import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useSchool } from '../../app/SchoolContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Button } from '../../components/ui/Button.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { Pagination } from '../../components/ui/DataTable.jsx';
import { FilterBar, PageHeader, Panel, PrintLayout } from '../../components/ui/Panel.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/States.jsx';
import { AUDIT_ACTIONS, describeAction } from './auditText.js';

const PAGE_SIZE = 50;
const ENTITY_TYPES = ['membership', 'role', 'user', 'session', 'school'];

function Json({ label, value }) {
  if (value == null) return null;
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted">{label}</p>
      <pre className="max-h-48 overflow-auto rounded-md bg-surface p-2 text-xs text-ink">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

/** Append-only audit trail. `scope` is 'school' (GET /audit-logs) or 'platform' (GET /platform/audit-logs). */
export function AuditLogPage({ scope = 'school' }) {
  const { me } = useAuth();
  const school = useSchool();
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);

  useEffect(() => setPage(1), [action, entityType]);

  const path = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (action) p.set('action', action);
    if (entityType) p.set('entityType', entityType);
    return `${scope === 'platform' ? '/platform/audit-logs' : '/audit-logs'}?${p}`;
  }, [scope, page, action, entityType]);
  const state = useApi(path);
  const rows = state.data ?? [];

  return (
    <PrintLayout
      title="Audit log"
      schoolName={scope === 'platform' ? 'Platform' : (school?.name ?? me.activeSchool?.name)}
    >
      <PageHeader
        title={scope === 'platform' ? 'Platform audit log' : 'Audit log'}
        description="Every security-relevant change, newest first. Entries cannot be edited or deleted."
        actions={
          <Button variant="secondary" icon={Printer} onClick={() => window.print()}>
            Print
          </Button>
        }
      />
      <FilterBar>
        <Select
          aria-label="Filter by action"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          className="w-full sm:w-64"
        >
          <option value="">All actions</option>
          {AUDIT_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {describeAction(a)}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Filter by record type"
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
          className="w-full sm:w-48"
        >
          <option value="">All record types</option>
          {ENTITY_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
      </FilterBar>
      <Panel bodyClassName="p-0">
        {state.error && !state.data ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Audit log entries</caption>
              <thead>
                <tr className="border-b border-line text-xs font-medium uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    When
                  </th>
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    Action
                  </th>
                  <th scope="col" className="hidden px-4 py-2 text-start font-medium sm:table-cell">
                    By
                  </th>
                  <th scope="col" className="hidden px-4 py-2 text-start font-medium md:table-cell">
                    Record
                  </th>
                  <th scope="col" className="w-10 px-2 py-2 print:hidden">
                    <span className="sr-only">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {state.loading && !state.data
                  ? Array.from({ length: 6 }, (_, i) => (
                      <tr key={i} className="border-b border-line/60">
                        <td colSpan={5} className="px-4 py-3">
                          <Skeleton className="h-4 w-2/3" />
                        </td>
                      </tr>
                    ))
                  : rows.map((r) => (
                      <Fragment key={r.id}>
                        <tr className="border-b border-line/60">
                          <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted">
                            {new Date(r.occurredAt).toLocaleString()}
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-medium text-ink">{describeAction(r.action)}</span>
                            <span className="block text-xs text-muted sm:hidden">
                              {r.actorName ?? 'System'}
                            </span>
                          </td>
                          <td className="hidden px-4 py-3 sm:table-cell">
                            {r.actorName ?? <span className="text-muted">System</span>}
                          </td>
                          <td className="hidden px-4 py-3 text-muted md:table-cell">
                            {r.entityType ?? '—'}
                            {r.entityId && (
                              <span className="ms-1 font-mono text-xs">
                                {r.entityId.slice(0, 8)}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-3 print:hidden">
                            <button
                              type="button"
                              aria-expanded={open === r.id}
                              aria-label={`Details for ${describeAction(r.action)}`}
                              onClick={() => setOpen(open === r.id ? null : r.id)}
                              className="rounded p-1 text-muted hover:bg-surface hover:text-ink"
                            >
                              <ChevronDown
                                className={`size-4 transition-transform ${open === r.id ? 'rotate-180' : ''}`}
                                aria-hidden="true"
                              />
                            </button>
                          </td>
                        </tr>
                        {open === r.id && (
                          <tr className="border-b border-line/60 bg-surface/50">
                            <td colSpan={5} className="space-y-3 px-4 py-3">
                              <dl className="grid gap-2 text-xs sm:grid-cols-3">
                                <div>
                                  <dt className="text-muted">Request ID</dt>
                                  <dd className="font-mono">{r.requestId ?? '—'}</dd>
                                </div>
                                <div>
                                  <dt className="text-muted">IP address</dt>
                                  <dd className="font-mono">{r.ip ?? '—'}</dd>
                                </div>
                                <div>
                                  <dt className="text-muted">Record ID</dt>
                                  <dd className="break-all font-mono">{r.entityId ?? '—'}</dd>
                                </div>
                              </dl>
                              <div className="grid gap-3 md:grid-cols-3">
                                <Json label="Before" value={r.before} />
                                <Json label="After" value={r.after} />
                                <Json label="Details" value={r.metadata} />
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
              </tbody>
            </table>
            {!state.loading && rows.length === 0 && (
              <EmptyState
                title={
                  action || entityType ? 'No entries match these filters' : 'No audit entries yet'
                }
              />
            )}
          </div>
        )}
        {state.meta && state.meta.total > 0 && (
          <div className="border-t border-line print:hidden">
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={state.meta.total}
              onPage={setPage}
            />
          </div>
        )}
      </Panel>
    </PrintLayout>
  );
}
