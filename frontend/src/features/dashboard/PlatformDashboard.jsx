import { Link } from 'react-router';
import {
  Building2,
  CheckCircle2,
  Database,
  PauseCircle,
  Server,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { PageHeader, Panel, StatCard } from '../../components/ui/Panel.jsx';
import { AsyncContent, EmptyState } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { ColumnChart } from '../../components/charts/Charts.jsx';

const monthLabel = (ym) =>
  new Date(`${ym}-15T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
const dayLabel = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

function HealthRow({ icon: Icon, label, ok, detail }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2 text-sm">
      <span className="flex items-center gap-2 text-ink">
        <Icon className="size-4 text-muted" aria-hidden="true" />
        {label}
      </span>
      {ok === null ? (
        <span className="text-muted">Checking…</span>
      ) : (
        <StatusBadge
          tone={ok ? 'success' : 'danger'}
          label={detail ?? (ok ? 'Operational' : 'Unavailable')}
        />
      )}
    </li>
  );
}

function SystemHealth({ failedLogins }) {
  const ready = useApi('/health/ready');
  const dbOk = ready.loading ? null : !ready.error;
  return (
    <Panel title="System health" description="Live checks from this browser">
      <ul className="divide-y divide-line">
        <HealthRow
          icon={Server}
          label="API"
          ok={ready.loading ? null : !(ready.error && ready.error.status === 0)}
        />
        <HealthRow icon={Database} label="Database" ok={dbOk} />
        {failedLogins !== undefined && (
          <HealthRow
            icon={ShieldAlert}
            label="Failed sign-ins (24 h)"
            ok={failedLogins < 50}
            detail={failedLogins.toLocaleString()}
          />
        )}
      </ul>
    </Panel>
  );
}

export function PlatformDashboard() {
  const state = useApi('/platform/dashboard');
  return (
    <>
      <PageHeader title="Platform overview" description="All registered schools" />
      <AsyncContent state={state} rows={6}>
        {(d) => (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard
                label="Total schools"
                value={d.schools.total}
                icon={Building2}
                hint={`${d.schools.byStatus.PENDING_SETUP} pending setup`}
              />
              <StatCard
                label="Active schools"
                value={d.schools.byStatus.ACTIVE}
                icon={CheckCircle2}
                tone="success"
              />
              <StatCard
                label="Suspended schools"
                value={d.schools.byStatus.SUSPENDED}
                icon={PauseCircle}
                tone="danger"
              />
              <StatCard
                label="Registered users"
                value={d.users.total}
                icon={Users}
                hint="All schools and platform"
              />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <Panel title="School registrations" description="Per month, last 12 months">
                <ColumnChart
                  title="School registrations per month"
                  valueLabel="Schools"
                  categoryLabel="Month"
                  tickEvery={2}
                  data={d.registrations.map((m) => ({
                    key: m.month,
                    label: monthLabel(m.month),
                    value: m.count,
                  }))}
                />
              </Panel>
              {d.activity ? (
                <Panel
                  title="Platform activity"
                  description="Audited platform events per day (UTC), last 14 days"
                >
                  <ColumnChart
                    title="Platform events per day"
                    valueLabel="Events"
                    tickEvery={2}
                    data={d.activity.perDay.map((x) => ({
                      key: x.day,
                      label: dayLabel(x.day),
                      value: x.count,
                    }))}
                  />
                </Panel>
              ) : (
                <Panel title="Platform activity">
                  <EmptyState title="Not available">
                    Requires the platform audit permission.
                  </EmptyState>
                </Panel>
              )}
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              <Panel
                className="lg:col-span-2"
                title="Recent school registrations"
                bodyClassName="p-0"
                actions={
                  <Link
                    to="/platform/schools"
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    All schools
                  </Link>
                }
              >
                <DataTable
                  caption="Recent school registrations"
                  columns={[
                    {
                      key: 'name',
                      header: 'School',
                      cell: (s) => <span className="font-medium">{s.name}</span>,
                    },
                    { key: 'code', header: 'Code', hideBelow: 'sm' },
                    {
                      key: 'status',
                      header: 'Status',
                      cell: (s) => <StatusBadge status={s.status} />,
                    },
                    {
                      key: 'registeredAt',
                      header: 'Registered',
                      hideBelow: 'md',
                      cell: (s) => new Date(s.registeredAt).toLocaleDateString(),
                    },
                  ]}
                  rows={d.recentSchools}
                  empty={<EmptyState title="No schools registered yet" />}
                />
              </Panel>
              <div className="space-y-4">
                <SystemHealth failedLogins={d.activity?.failedLogins24h} />
                <Panel title="Subscription revenue">
                  <p className="text-sm text-muted">No revenue is recorded yet.</p>
                </Panel>
              </div>
            </div>
          </div>
        )}
      </AsyncContent>
    </>
  );
}
