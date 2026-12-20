import { useState } from 'react';
import { MODULE_KEYS } from '@sms/shared';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Input, Select } from '../../components/ui/Field.jsx';
import { Pagination } from '../../components/ui/DataTable.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { localToday, money, Table, title } from '../finance/common.jsx';
import { MiniForm } from '../hr/shared.jsx';
import { limitText, megabytes, STATE_LABEL, Tabs, Thread, useSave, columns } from './shared.jsx';

const useCanManage = () => useAuth().me.platformPermissions.includes('platform.schools.manage');
const orNull = (v) => (v === '' ? null : Number(v));
const option = (value, label = value) => ({ value, label });

/** Tick boxes for a set of modules. */
function Modules({ legend, value, onChange }) {
  return (
    <fieldset className="text-sm">
      <legend className="mb-1 font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {MODULE_KEYS.map((m) => (
          <label key={m} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={value.includes(m)}
              onChange={(e) =>
                onChange(e.target.checked ? [...value, m] : value.filter((x) => x !== m))
              }
            />
            {title(m.toUpperCase())}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// ── One school ───────────────────────────────────────────────────────────────────────────

function SubscriptionForm({ schoolId, record, plans, save }) {
  const [f, setF] = useState({
    planId: record?.planId ?? '',
    cycle: record?.cycle ?? 'MONTHLY',
    startsOn: record?.startsOn.slice(0, 10) ?? localToday(),
    endsOn: record?.endsOn.slice(0, 10) ?? localToday(),
    studentLimit: record?.studentLimit ?? '',
    userLimit: record?.userLimit ?? '',
    storageLimitMb: record?.storageLimitMb ?? '',
    offlineEnabled: record?.offlineEnabled ?? '',
  });
  const [disabled, setDisabled] = useState(record?.disabledModules ?? []);
  const set = (name) => (e) => setF((s) => ({ ...s, [name]: e.target.value }));
  const input = (name, label, type) => (
    <FormField label={label}>
      {(a) => <Input {...a} type={type} value={f[name]} onChange={set(name)} />}
    </FormField>
  );
  const select = (name, label, options) => (
    <FormField label={label}>
      {(a) => (
        <Select {...a} required={name === 'planId'} value={String(f[name])} onChange={set(name)}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save(`/platform/schools/${schoolId}/subscription`, 'PUT', {
          ...f,
          studentLimit: orNull(f.studentLimit),
          userLimit: orNull(f.userLimit),
          storageLimitMb: orNull(f.storageLimitMb),
          offlineEnabled: f.offlineEnabled === '' ? null : String(f.offlineEnabled) === 'true',
          disabledModules: disabled,
          ...(record && { version: record.version }),
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-4">
        {select('planId', 'Plan', [
          option('', 'Choose…'),
          ...plans.map((p) => option(p.id, p.name)),
        ])}
        {select(
          'cycle',
          'Billing',
          ['TRIAL', 'MONTHLY', 'ANNUAL'].map((c) => option(c, title(c))),
        )}
        {input('startsOn', 'Starts on', 'date')}
        {input('endsOn', 'Ends on', 'date')}
        {input('studentLimit', 'Student limit', 'number')}
        {input('userLimit', 'User limit', 'number')}
        {input('storageLimitMb', 'File space (MB)', 'number')}
        {select('offlineEnabled', 'Working offline', [
          option('', 'As the plan says'),
          option('true', 'Allowed'),
          option('false', 'Not allowed'),
        ])}
      </div>
      <p className="text-xs text-muted">Empty limits follow the plan.</p>
      <Modules legend="Switched off for this school" value={disabled} onChange={setDisabled} />
      <Button type="submit">Save subscription</Button>
    </form>
  );
}

function SchoolDetail({ id, plans, onChanged }) {
  const canManage = useCanManage();
  const detail = useApi(`/platform/schools/${id}/subscription`);
  const { save, error } = useSave(async () => {
    await detail.reload();
    await onChanged();
  });
  if (!detail.data) return <Alert>{detail.error?.message}</Alert>;
  const { school, administrators, record, subscription, usage, onboarding, invoices } = detail.data;
  const invoicePath = `/platform/schools/${id}/invoices`;
  const open = invoices.find((i) => i.status === 'OPEN');
  return (
    <Panel title={school.name}>
      <div className="space-y-4">
        <p className="text-sm">
          {subscription
            ? `${subscription.planName} · ${STATE_LABEL[subscription.state]} · ends ${subscription.endsOn}`
            : 'No subscription'}
          {` · ${usage.students} students, ${usage.users} users, ${megabytes(usage.storageBytes)} of files`}
          {` · setup ${onboarding.done} of ${onboarding.total}`}
        </p>
        <p className="text-sm text-muted">
          Administrators:{' '}
          {administrators.map((a) => `${a.fullName} (${a.email})`).join(', ') || 'none'}
        </p>
        <Alert>{error}</Alert>
        {canManage && (
          <SubscriptionForm
            key={record?.version ?? 'new'}
            schoolId={id}
            record={record}
            plans={plans}
            save={save}
          />
        )}
        <Table
          empty="No invoices yet."
          head={columns(['Invoice', 'Period', 'Amount', 'Paid', 'State', ''])}
          rows={invoices.map((i) => ({
            key: i.id,
            cells: [
              i.number,
              `${i.periodStart.slice(0, 10)} to ${i.periodEnd.slice(0, 10)}`,
              money(i.amount, i.currency),
              i.payments.map((p) => money(p.amount, i.currency)).join(' + ') || '—',
              title(i.status),
              canManage && i.status === 'OPEN' && !i.payments.length ? (
                <Button
                  key="void"
                  variant="secondary"
                  onClick={() => save(`${invoicePath}/${i.id}/void`, 'POST')}
                >
                  Void
                </Button>
              ) : null,
            ],
          }))}
        />
        {canManage && open && (
          <MiniForm
            key={`${open.id}-${open.payments.length}`}
            submit="Record payment"
            fields={[
              { name: 'amount', label: `Amount received for ${open.number}` },
              { name: 'method', label: 'Method' },
              { name: 'reference', label: 'Reference (optional)' },
              { name: 'paidOn', label: 'Paid on', type: 'date', initial: localToday() },
            ]}
            onSubmit={(v) =>
              save(`${invoicePath}/${open.id}/payments`, 'POST', {
                ...v,
                reference: v.reference || null,
              })
            }
          />
        )}
        {canManage && !open && (
          <MiniForm
            submit="Create invoice"
            fields={[
              {
                name: 'planId',
                label: 'Invoice for plan',
                options: plans.map((p) => option(p.id, p.name)),
              },
              {
                name: 'cycle',
                label: 'Period',
                options: [option('MONTHLY', 'One month'), option('ANNUAL', 'One year')],
              },
            ]}
            onSubmit={(v) => save(invoicePath, 'POST', v)}
          />
        )}
      </div>
    </Panel>
  );
}

function Subscriptions() {
  const [page, setPage] = useState(1);
  const list = useApi(`/platform/subscriptions?page=${page}`);
  const plans = useApi('/platform/plans');
  const [chosen, setChosen] = useState(null);
  return (
    <div className="space-y-3">
      <Alert>{list.error?.message}</Alert>
      <Panel title="Schools">
        <Table
          empty="No schools yet."
          head={columns([
            'School',
            'Plan',
            'State',
            'Ends',
            'Students',
            'Users',
            'Changes, 30 days',
            '',
          ])}
          rows={(list.data ?? []).map((s) => ({
            key: s.id,
            cells: [
              `${s.name} (${s.code})`,
              s.subscription?.planName ?? '—',
              s.subscription ? STATE_LABEL[s.subscription.state] : 'No subscription',
              s.subscription?.endsOn ?? '—',
              limitText(s.usage.students, s.subscription?.limits.students),
              limitText(s.usage.users, s.subscription?.limits.users),
              s.usage.actions30d,
              <Button key="open" variant="secondary" onClick={() => setChosen(s.id)}>
                Manage
              </Button>,
            ],
          }))}
        />
        {list.meta && <Pagination {...list.meta} onPage={setPage} />}
      </Panel>
      {chosen && (
        <SchoolDetail key={chosen} id={chosen} plans={plans.data ?? []} onChanged={list.reload} />
      )}
    </div>
  );
}

// ── Plans ────────────────────────────────────────────────────────────────────────────────

const PLAN_FIELDS = [
  { name: 'priceMonthly', label: 'Price per month' },
  { name: 'priceAnnual', label: 'Price per year' },
  { name: 'currency', label: 'Currency' },
  { name: 'trialDays', label: 'Trial days', type: 'number' },
  { name: 'graceDays', label: 'Grace days', type: 'number' },
  { name: 'studentLimit', label: 'Student limit', type: 'number' },
  { name: 'userLimit', label: 'User limit', type: 'number' },
  { name: 'storageLimitMb', label: 'File space (MB)', type: 'number' },
];

function PlanEditor({ plan, onSaved }) {
  const { save, error } = useSave(onSaved);
  const [modules, setModules] = useState(plan.modules);
  const [offline, setOffline] = useState(plan.offlineEnabled);
  return (
    <Panel title={plan.name}>
      <div className="space-y-3">
        <Alert>{error}</Alert>
        <Modules legend="Modules included" value={modules} onChange={setModules} />
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={offline} onChange={(e) => setOffline(e.target.checked)} />
          Working offline included
        </label>
        <MiniForm
          submit="Save plan"
          fields={PLAN_FIELDS.map((f) => ({ ...f, initial: String(plan[f.name] ?? '') }))}
          onSubmit={(v) =>
            save(`/platform/plans/${plan.id}`, 'PATCH', {
              priceMonthly: v.priceMonthly,
              priceAnnual: v.priceAnnual,
              currency: v.currency.toUpperCase(),
              trialDays: Number(v.trialDays),
              graceDays: Number(v.graceDays),
              studentLimit: orNull(v.studentLimit),
              userLimit: orNull(v.userLimit),
              storageLimitMb: orNull(v.storageLimitMb),
              modules,
              offlineEnabled: offline,
              version: plan.version,
            })
          }
        />
      </div>
    </Panel>
  );
}

function Plans() {
  const canManage = useCanManage();
  const plans = useApi('/platform/plans');
  const [chosen, setChosen] = useState(null);
  const plan = (plans.data ?? []).find((p) => p.id === chosen);
  return (
    <div className="space-y-3">
      <Alert>{plans.error?.message}</Alert>
      <Table
        empty="No plans."
        head={columns(['Plan', 'Per month', 'Per year', 'Students', 'Users', 'Modules', ''])}
        rows={(plans.data ?? []).map((p) => ({
          key: p.id,
          cells: [
            p.name,
            money(p.priceMonthly, p.currency),
            money(p.priceAnnual, p.currency),
            p.studentLimit ?? 'No limit',
            p.userLimit ?? 'No limit',
            p.modules.length,
            canManage ? (
              <Button key="edit" variant="secondary" onClick={() => setChosen(p.id)}>
                Edit
              </Button>
            ) : null,
          ],
        }))}
      />
      {plan && <PlanEditor key={`${plan.id}-${plan.version}`} plan={plan} onSaved={plans.reload} />}
    </div>
  );
}

// ── Revenue, support and settings ────────────────────────────────────────────────────────

function Revenue() {
  const { data, error } = useApi('/platform/revenue');
  if (!data) return <Alert>{error?.message}</Alert>;
  return (
    <div className="space-y-3">
      <Panel title="Payments received by month">
        <Table
          empty="No payments recorded."
          head={columns(['Month', 'Amount', 'Payments'])}
          rows={data.months.map((m) => ({
            key: `${m.month}-${m.currency}`,
            cells: [m.month, money(m.amount, m.currency), m.payments],
          }))}
        />
      </Panel>
      <Panel title="Unpaid invoices">
        <Table
          empty="Nothing is outstanding."
          head={columns(['Currency', 'Amount owed', 'Invoices'])}
          rows={data.outstanding.map((o) => ({
            key: o.currency,
            cells: [o.currency, money(o.amount, o.currency), o.invoices],
          }))}
        />
      </Panel>
    </div>
  );
}

function Requests() {
  const canManage = useCanManage();
  const tickets = useApi('/platform/support');
  const [open, setOpen] = useState(null);
  return (
    <div className="space-y-3">
      <Table
        empty="No support requests."
        head={columns(['School', 'Subject', 'State', ''])}
        rows={(tickets.data ?? []).map((t) => ({
          key: t.id,
          cells: [
            t.schoolName,
            t.subject,
            title(t.status),
            <Button key="open" variant="secondary" onClick={() => setOpen(t.id)}>
              Open
            </Button>,
          ],
        }))}
      />
      {open && (
        <Panel title="Request">
          <Thread
            key={open}
            base={`/platform/support/${open}`}
            fromPlatform={canManage}
            onChanged={tickets.reload}
          />
        </Panel>
      )}
    </div>
  );
}

function Settings() {
  const canManage = useCanManage();
  const settings = useApi('/platform/settings');
  const plans = useApi('/platform/plans');
  const { save, error } = useSave(settings.reload);
  if (!settings.data || !plans.data) return <Alert>{settings.error?.message}</Alert>;
  const s = settings.data;
  return (
    <Panel title="Platform settings">
      <Alert>{error}</Alert>
      {canManage ? (
        <MiniForm
          key={s.version}
          submit="Save settings"
          fields={[
            {
              name: 'trialPlanCode',
              label: 'Trial plan for new schools',
              initial: s.trialPlanCode ?? '',
              options: plans.data.map((p) => option(p.code, p.name)),
            },
            {
              name: 'supportEmail',
              label: 'Support e-mail shown to schools',
              type: 'email',
              initial: s.supportEmail ?? '',
            },
          ]}
          onSubmit={(v) =>
            save('/platform/settings', 'PATCH', {
              trialPlanCode: v.trialPlanCode || null,
              supportEmail: v.supportEmail || null,
              version: s.version,
            })
          }
        />
      ) : (
        <p className="text-sm">Support e-mail: {s.supportEmail ?? '—'}</p>
      )}
    </Panel>
  );
}

export function BillingPage() {
  return (
    <>
      <PageHeader
        title="Subscriptions and billing"
        description="Plans, renewals, payments and support."
      />
      <Tabs
        tabs={[
          { key: 'schools', label: 'Subscriptions', View: Subscriptions },
          { key: 'plans', label: 'Plans', View: Plans },
          { key: 'revenue', label: 'Revenue', View: Revenue },
          { key: 'support', label: 'Support', View: Requests },
          { key: 'settings', label: 'Settings', View: Settings },
        ]}
      />
    </>
  );
}
