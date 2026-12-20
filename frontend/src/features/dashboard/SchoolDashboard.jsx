import { Link } from 'react-router';
import {
  Activity,
  Building,
  Clock,
  Download,
  ListChecks,
  ScrollText,
  ShieldCheck,
  ShieldPlus,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useCachedApi } from '../../hooks/useCachedApi.js';
import { StaleNotice } from '../../components/ui/StaleNotice.jsx';
import { PageHeader, Panel, StatCard } from '../../components/ui/Panel.jsx';
import { AsyncContent, EmptyState } from '../../components/ui/States.jsx';
import { BarList, ColumnChart } from '../../components/charts/Charts.jsx';
import { describeAction } from '../settings/auditText.js';
import { profileFor } from './profiles.js';
import { SchoolSwitcher } from './SchoolSwitcher.jsx';

const dayLabel = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
const timeAgo = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};

function QuickActions({ can }) {
  const actions = [
    can('users.manage') && { to: '/settings/users?invite=1', label: 'Invite user', icon: UserPlus },
    can('roles.manage') && { to: '/settings/roles?new=1', label: 'Create role', icon: ShieldPlus },
    can('users.read') &&
      can('reports.export') && { to: '/settings/users', label: 'Export users', icon: Download },
    can('audit.read') && { to: '/settings/audit-log', label: 'Audit log', icon: ScrollText },
  ].filter(Boolean);
  if (!actions.length) return null;
  return (
    <div className="flex flex-wrap gap-2" aria-label="Quick actions">
      {actions.map(({ to, label, icon: Icon }) => (
        <Link
          key={label}
          to={to}
          className="inline-flex h-9 items-center gap-2 rounded-md border border-line bg-card px-3 text-sm font-medium text-ink shadow-xs hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon className="size-4 text-primary" aria-hidden="true" />
          {label}
        </Link>
      ))}
    </div>
  );
}

/** Progressive disclosure: what this dashboard will show once the modules exist. */
function PlannedWidgets({ profile }) {
  if (!profile.planned.length) return null;
  return (
    <details className="group rounded-lg border border-dashed border-line bg-card/60 px-4 py-3 text-sm">
      <summary className="flex cursor-pointer items-center gap-2 font-medium text-ink marker:content-none">
        <ListChecks className="size-4 text-muted" aria-hidden="true" />
        Planned for this dashboard ({profile.planned.length})
        <span className="text-xs font-normal text-muted">
          — appear as their modules are built; no sample numbers are shown
        </span>
      </summary>
      <ul className="mt-3 grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {profile.planned.map((w) => (
          <li key={w.label} className="flex items-start justify-between gap-3 text-muted">
            <span>{w.label}</span>
            <span className="shrink-0 rounded bg-slate-100 px-1.5 text-xs">Planned</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function SchoolDashboard() {
  const { me, can } = useAuth();
  const state = useCachedApi('/dashboard', 'dashboard');
  const profile = profileFor(me.roles);

  return (
    <>
      <PageHeader
        title={profile.title}
        description={me.activeSchool.name}
        actions={
          me.schools.filter((s) => s.status === 'ACTIVE').length > 1 && <SchoolSwitcher compact />
        }
      />
      <AsyncContent state={state} rows={6}>
        {(d) => (
          <div className="space-y-4">
            <StaleNotice asOf={state.asOf} onRetry={state.reload} />
            {/* Quick actions need the server, so they are hidden while showing a saved copy. */}
            {!state.asOf && <QuickActions can={can} />}

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {d.users ? (
                <>
                  <StatCard
                    label="Active users"
                    value={d.users.byStatus.ACTIVE}
                    icon={UserCheck}
                    tone="success"
                  />
                  <StatCard
                    label="Pending invitations"
                    value={d.users.byStatus.INVITED}
                    icon={Clock}
                    tone="warning"
                  />
                  <StatCard
                    label="Suspended users"
                    value={d.users.byStatus.SUSPENDED}
                    icon={UserX}
                    tone="danger"
                  />
                  <StatCard label="Custom roles" value={d.users.customRoles} icon={ShieldCheck} />
                </>
              ) : (
                <>
                  <StatCard
                    label="Your roles"
                    value={me.roles.length}
                    hint={me.roles.map((r) => r.name).join(', ') || '—'}
                    icon={ShieldCheck}
                  />
                  <StatCard label="Branches" value={d.school.branchCount} icon={Building} />
                </>
              )}
            </div>

            {(d.activity || d.users) && (
              <div className="grid gap-4 lg:grid-cols-5">
                {d.activity && (
                  <Panel
                    className="lg:col-span-3"
                    title="Activity"
                    description="Audited actions per day, last 14 days"
                  >
                    <ColumnChart
                      title="Audited actions per day, last 14 days"
                      valueLabel="Actions"
                      tickEvery={2}
                      data={d.activity.perDay.map((x) => ({
                        key: x.day,
                        label: dayLabel(x.day),
                        short: dayLabel(x.day),
                        value: x.count,
                      }))}
                    />
                  </Panel>
                )}
                {d.users && (
                  <Panel
                    className="lg:col-span-2"
                    title="Active users by role"
                    description={`${d.users.total.toLocaleString()} users in total`}
                  >
                    {d.users.byRole.length ? (
                      <BarList
                        title="Active users by role"
                        valueLabel="Users"
                        categoryLabel="Role"
                        data={d.users.byRole.map((r) => ({
                          key: r.key,
                          label: r.name,
                          value: r.count,
                        }))}
                      />
                    ) : (
                      <EmptyState title="No active users with roles yet" />
                    )}
                  </Panel>
                )}
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-5">
              {d.activity && (
                <Panel
                  className="lg:col-span-3"
                  title="Recent activity"
                  actions={
                    <Link
                      to="/settings/audit-log"
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      View all
                    </Link>
                  }
                  bodyClassName="p-0"
                >
                  {d.activity.recent.length ? (
                    <ul className="divide-y divide-line">
                      {d.activity.recent.map((e) => (
                        <li key={e.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                          <Activity
                            className="mt-0.5 size-4 shrink-0 text-muted"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="text-ink">{describeAction(e.action)}</span>
                            <span className="block truncate text-xs text-muted">
                              {e.actorName ?? 'System'}
                            </span>
                          </span>
                          <time dateTime={e.occurredAt} className="shrink-0 text-xs text-muted">
                            {timeAgo(e.occurredAt)}
                          </time>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <EmptyState title="No activity yet" />
                  )}
                </Panel>
              )}
              <Panel className={d.activity ? 'lg:col-span-2' : 'lg:col-span-5'} title="School">
                <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
                  <dt className="text-muted">Code</dt>
                  <dd>{d.school.code}</dd>
                  <dt className="text-muted">Location</dt>
                  <dd>{[d.school.city, d.school.country].filter(Boolean).join(', ') || '—'}</dd>
                  <dt className="text-muted">Time zone</dt>
                  <dd>{d.school.timezone}</dd>
                  <dt className="text-muted">Currency</dt>
                  <dd>{d.school.defaultCurrency}</dd>
                  <dt className="text-muted">Branches</dt>
                  <dd>{d.school.branchCount}</dd>
                  <dt className="text-muted">Modules on</dt>
                  <dd>{d.school.enabledModules.length}</dd>
                </dl>
              </Panel>
            </div>

            <PlannedWidgets profile={profile} />
          </div>
        )}
      </AsyncContent>
    </>
  );
}
