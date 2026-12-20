import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { Table, useAction } from '../finance/common.jsx';
import { MiniForm, useStaffList } from './shared.jsx';

const post = (path, body) => api(path, { method: 'POST', body });
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const balanceRows = (balances) =>
  balances.map((b) => ({
    key: b.leaveTypeId,
    cells: [b.name, b.used, b.pending, b.remaining ?? 'No limit'],
  }));
const BALANCE_HEAD = [
  { label: 'Leave' },
  { label: 'Taken', end: true },
  { label: 'Waiting', end: true },
  { label: 'Left', end: true },
];

const requestFields = (types) => [
  {
    name: 'leaveTypeId',
    label: 'Kind of leave',
    options: types.map((t) => ({ value: t.id, label: t.name })),
  },
  { name: 'startDate', label: 'From', type: 'date' },
  { name: 'endDate', label: 'To', type: 'date' },
  { name: 'reason', label: 'Reason (optional)' },
];

export function MyLeave() {
  const mine = useApi('/hr/me');
  const types = useApi('/hr/leave/types');
  const slips = useApi('/payroll/me');
  const action = useAction(mine.reload);
  if (!mine.data) return <p className="text-sm text-muted">Loading…</p>;
  const { staff, balances, requests } = mine.data;
  if (!staff) {
    return (
      <p className="text-sm text-muted">
        Your login is not linked to a staff record, so there is no leave or pay to show. Ask the
        office to link it.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <Panel title="My leave this year" bodyClassName="p-0">
        <Table head={BALANCE_HEAD} rows={balanceRows(balances)} empty="No kinds of leave yet." />
      </Panel>
      <Panel title="Ask for leave">
        <MiniForm
          fields={requestFields(types.data ?? [])}
          submit="Send request"
          onSubmit={async (v) => {
            await post('/hr/me/leave', v);
            mine.reload();
          }}
        />
      </Panel>
      <Panel title="My requests" bodyClassName="p-0">
        {action.error && <Alert>{action.error}</Alert>}
        <Table
          head={[{ label: 'Leave' }, { label: 'Dates' }, { label: 'State' }, { label: '' }]}
          rows={requests.map((r) => ({
            key: r.id,
            cells: [
              r.leaveType,
              `${r.startDate} to ${r.endDate} (${r.days})`,
              `${r.status.toLowerCase()}${r.decisionNote ? ` – ${r.decisionNote}` : ''}`,
              ['PENDING', 'APPROVED'].includes(r.status) && (
                <Button
                  key="c"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    action
                      .run(`/hr/leave/requests/${r.id}/cancel`, {
                        method: 'POST',
                        body: { version: r.version },
                      })
                      .catch(() => {})
                  }
                >
                  Cancel
                </Button>
              ),
            ],
          }))}
        />
      </Panel>
      <Panel title="My payslips" bodyClassName="p-0">
        <Table
          empty="No final payslips yet."
          head={[{ label: 'Month' }, { label: 'Details' }, { label: 'Net', end: true }]}
          rows={(slips.data ?? []).map((s) => ({
            key: s.id,
            cells: [
              s.periodStart.slice(0, 7),
              [`Basic ${s.basic}`, ...s.lines.map((l) => `${l.name} ${l.amount}`)].join(' · '),
              `${s.net} ${s.currency}`,
            ],
          }))}
        />
      </Panel>
    </div>
  );
}

export function LeaveDesk() {
  const { me } = useAuth();
  const can = (p) => me.permissions.includes(p);
  const list = useApi('/hr/leave/requests?status=PENDING');
  const approved = useApi('/hr/leave/requests?status=APPROVED');
  const types = useApi('/hr/leave/types');
  const staff = useStaffList();
  const action = useAction(list.reload, approved.reload);
  const decide = (r, decision) =>
    action
      .run(`/hr/leave/requests/${r.id}/decide`, {
        method: 'POST',
        body: { version: r.version, decision },
      })
      .catch(() => {});
  const rows = (data, withButtons) =>
    (data ?? []).map((r) => ({
      key: r.id,
      cells: [
        r.staffName,
        r.leaveType,
        `${r.startDate} to ${r.endDate} (${r.days})`,
        withButtons && can('leave.approve') ? (
          <span key="a" className="flex gap-2">
            <Button size="sm" onClick={() => decide(r, 'APPROVE')}>
              Approve
            </Button>
            <Button size="sm" variant="secondary" onClick={() => decide(r, 'REJECT')}>
              Reject
            </Button>
          </span>
        ) : (
          (r.reason ?? '')
        ),
      ],
    }));
  const head = [{ label: 'Staff' }, { label: 'Leave' }, { label: 'Dates' }, { label: '' }];

  return (
    <div className="space-y-3">
      {action.error && <Alert>{action.error}</Alert>}
      <Panel title="Waiting for a decision" bodyClassName="p-0">
        <Table head={head} rows={rows(list.data, true)} empty="Nothing is waiting." />
      </Panel>
      <Panel title="Approved" bodyClassName="p-0">
        <Table head={head} rows={rows(approved.data, false)} />
      </Panel>
      {can('leave.manage') && (
        <Panel title="Record leave for a staff member">
          <MiniForm
            fields={[
              { name: 'staffId', label: 'Staff member', options: staff },
              ...requestFields(types.data ?? []),
            ]}
            submit="Record request"
            onSubmit={async (v) => {
              await post('/hr/leave/requests', v);
              list.reload();
            }}
          />
        </Panel>
      )}
    </div>
  );
}

export function HrSetup() {
  const types = useApi('/hr/leave/types');
  const positions = useApi('/hr/positions');
  const settings = useApi('/hr/settings');
  const staff = useStaffList();
  const action = useAction(settings.reload);
  const off = settings.data?.weekendDays ?? [];
  const toggle = (d) =>
    action
      .run('/hr/settings', {
        method: 'PUT',
        body: {
          version: settings.data.version,
          weekendDays: off.includes(d) ? off.filter((x) => x !== d) : [...off, d],
        },
      })
      .catch(() => {});

  return (
    <div className="space-y-3">
      <Panel title="Weekly days off" description="Not counted as leave.">
        {action.error && <Alert>{action.error}</Alert>}
        <div className="flex flex-wrap gap-3 text-sm">
          {WEEKDAYS.map((label, d) => (
            <label key={label} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={off.includes(d)}
                disabled={!settings.data}
                onChange={() => toggle(d)}
              />
              {label}
            </label>
          ))}
        </div>
      </Panel>
      <Panel title="Kinds of leave">
        <Table
          head={[{ label: 'Name' }, { label: 'Days a year' }, { label: 'Pay' }]}
          rows={(types.data ?? []).map((t) => ({
            key: t.id,
            cells: [t.name, t.annualDays ?? 'No limit', t.paid ? 'Paid' : 'Unpaid'],
          }))}
        />
        <MiniForm
          fields={[
            { name: 'name', label: 'Name' },
            { name: 'annualDays', label: 'Days a year (empty = no limit)' },
            {
              name: 'paid',
              label: 'Pay',
              initial: 'yes',
              options: [
                { value: 'yes', label: 'Paid' },
                { value: 'no', label: 'Unpaid' },
              ],
            },
          ]}
          submit="Add kind of leave"
          onSubmit={async (v) => {
            await post('/hr/leave/types', {
              name: v.name,
              annualDays: v.annualDays === '' ? null : Number(v.annualDays),
              paid: v.paid !== 'no',
            });
            types.reload();
          }}
        />
      </Panel>
      <Panel title="Job positions">
        <Table
          head={[{ label: 'Position' }, { label: 'Held by' }]}
          rows={(positions.data ?? []).map((p) => ({
            key: p.id,
            cells: [p.title, p.holders.map((h) => h.name).join(', ') || '—'],
          }))}
        />
        <MiniForm
          fields={[{ name: 'title', label: 'New position' }]}
          submit="Add position"
          onSubmit={async (v) => {
            await post('/hr/positions', v);
            positions.reload();
          }}
        />
        <MiniForm
          fields={[
            { name: 'staffId', label: 'Staff member', options: staff },
            {
              name: 'positionId',
              label: 'Position',
              options: (positions.data ?? []).map((p) => ({ value: p.id, label: p.title })),
            },
          ]}
          submit="Give position"
          onSubmit={async (v) => {
            await post(`/hr/positions/${v.positionId}/assign`, { staffId: v.staffId });
            positions.reload();
          }}
        />
      </Panel>
    </div>
  );
}
