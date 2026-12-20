import { useState } from 'react';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { money, Table, title } from '../finance/common.jsx';
import { MiniForm } from '../hr/shared.jsx';
import { limitText, megabytes, STATE_LABEL, Tabs, Thread, useSave, columns } from './shared.jsx';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function Plan() {
  const { data, error } = useApi('/subscription');
  if (!data) return <Alert>{error?.message}</Alert>;
  const { subscription: s, usage, invoices, supportEmail } = data;
  const facts = s
    ? [
        ['Plan', s.planName],
        ['State', STATE_LABEL[s.state]],
        ['Ends on', s.endsOn],
        ['Students', limitText(usage.students, s.limits.students)],
        ['Users', limitText(usage.users, s.limits.users)],
        [
          'Files',
          limitText(
            megabytes(usage.storageBytes),
            s.limits.storageMb && `${s.limits.storageMb} MB`,
          ),
        ],
        ['Working offline', s.offline ? 'Included' : 'Not included'],
        ['Modules', s.modules.map((m) => title(m.toUpperCase())).join(', ')],
      ]
    : [];
  return (
    <div className="space-y-3">
      <Panel title="Your plan">
        {s ? (
          <dl className="grid gap-2 text-sm sm:grid-cols-3">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-muted">This school has no subscription and no plan limits.</p>
        )}
        {supportEmail && <p className="mt-2 text-sm">Questions: {supportEmail}</p>}
      </Panel>
      <Panel title="Invoices and payments">
        <Table
          empty="No invoices yet."
          head={columns(['Number', 'Period', 'Amount', 'State', 'Payments'])}
          rows={invoices.map((i) => ({
            key: i.id,
            cells: [
              i.number,
              `${i.periodStart.slice(0, 10)} to ${i.periodEnd.slice(0, 10)}`,
              money(i.amount, i.currency),
              title(i.status),
              i.payments
                .map((p) => `${p.paidOn.slice(0, 10)}: ${money(p.amount, i.currency)}`)
                .join('; ') || '—',
            ],
          }))}
        />
      </Panel>
    </div>
  );
}

function Profile() {
  const config = useApi('/school/configuration');
  const { save, error } = useSave(config.reload);
  if (!config.data) return <Alert>{config.error?.message}</Alert>;
  const { branding, settings, onboarding } = config.data;
  return (
    <div className="space-y-3">
      <Panel title={`Setting up: ${onboarding.done} of ${onboarding.total} done`}>
        <ul className="text-sm">
          {onboarding.steps.map((s) => (
            <li key={s.key} className={s.done ? 'text-success' : 'text-muted'}>
              {s.done ? '✓' : '○'} {s.label}
            </li>
          ))}
        </ul>
      </Panel>
      <Alert>{error}</Alert>
      <Panel title="Branding">
        <MiniForm
          key={branding.version}
          submit="Save branding"
          fields={[
            { name: 'displayName', label: 'Display name', initial: branding.displayName ?? '' },
            {
              name: 'primaryColor',
              label: 'Main colour',
              type: 'color',
              initial: branding.primaryColor,
            },
            {
              name: 'sidebarColor',
              label: 'Sidebar colour',
              type: 'color',
              initial: branding.sidebarColor,
            },
          ]}
          onSubmit={(v) => save('/school/branding', 'PATCH', { ...v, version: branding.version })}
        />
      </Panel>
      <Panel title="Settings">
        <MiniForm
          key={settings.version}
          submit="Save settings"
          fields={[
            {
              name: 'dateFormat',
              label: 'Date format',
              initial: settings.dateFormat,
              options: ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'].map((v) => ({
                value: v,
                label: v,
              })),
            },
            {
              name: 'weekStartsOn',
              label: 'Week starts on',
              initial: String(settings.weekStartsOn),
              options: DAYS.map((label, i) => ({ value: String(i), label })),
            },
            {
              name: 'offlineGrantDays',
              label: 'Days of offline access',
              type: 'number',
              initial: String(settings.offlineGrantDays),
            },
          ]}
          onSubmit={(v) =>
            save('/school/settings', 'PATCH', {
              dateFormat: v.dateFormat,
              weekStartsOn: Number(v.weekStartsOn),
              offlineGrantDays: Number(v.offlineGrantDays),
              version: settings.version,
            })
          }
        />
      </Panel>
    </div>
  );
}

function Support() {
  const tickets = useApi('/support/tickets');
  const [open, setOpen] = useState(null);
  return (
    <div className="space-y-3">
      <Panel title="Ask for help">
        <MiniForm
          submit="Send request"
          fields={[
            { name: 'subject', label: 'Subject' },
            { name: 'body', label: 'What do you need?' },
          ]}
          onSubmit={async (v) => {
            await api('/support/tickets', { method: 'POST', body: v });
            await tickets.reload();
          }}
        />
      </Panel>
      <Panel title="Your requests">
        <Table
          empty="No requests yet."
          head={columns(['Subject', 'State', 'Updated', ''])}
          rows={(tickets.data ?? []).map((t) => ({
            key: t.id,
            cells: [
              t.subject,
              title(t.status),
              new Date(t.updatedAt).toLocaleDateString(),
              <Button key="open" variant="secondary" onClick={() => setOpen(t.id)}>
                Open
              </Button>,
            ],
          }))}
        />
      </Panel>
      {open && (
        <Panel title="Request">
          <Thread key={open} base={`/support/tickets/${open}`} onChanged={tickets.reload} />
        </Panel>
      )}
    </div>
  );
}

export function SchoolAccountPage() {
  return (
    <>
      <PageHeader title="Plan and school profile" description="Subscription, setup and help." />
      <Tabs
        tabs={[
          { key: 'plan', label: 'Subscription', View: Plan },
          { key: 'profile', label: 'School profile', View: Profile },
          { key: 'support', label: 'Support', View: Support },
        ]}
      />
    </>
  );
}
