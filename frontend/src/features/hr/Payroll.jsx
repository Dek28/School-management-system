import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { Table, useAction } from '../finance/common.jsx';
import { MiniForm, useStaffList } from './shared.jsx';

const post = (path, body) => api(path, { method: 'POST', body });
const KINDS = [
  { value: 'ALLOWANCE', label: 'Allowance (added)' },
  { value: 'DEDUCTION', label: 'Deduction (taken off)' },
];
const METHODS = [
  { value: 'CASH', label: 'Cash' },
  { value: 'BANK', label: 'Bank' },
  { value: 'MOBILE_MONEY', label: 'Mobile money' },
  { value: 'OTHER', label: 'Other' },
];
const STATE = {
  DRAFT: { tone: 'neutral', label: 'Draft' },
  APPROVED: { tone: 'warning', label: 'Approved, not final' },
  FINALIZED: { tone: 'success', label: 'Final' },
  CANCELLED: { tone: 'danger', label: 'Cancelled' },
};

export function Salaries() {
  const { me } = useAuth();
  const prepare = me.permissions.includes('payroll.prepare');
  const components = useApi('/payroll/components');
  const structures = useApi('/payroll/structures');
  const salaries = useApi('/payroll/salaries');
  const staff = useStaffList();
  const named = (id) => components.data?.find((c) => c.id === id)?.name ?? '';
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        No tax or legal deduction is built in. Add only what your school has confirmed it must
        apply.
      </p>
      <Panel title="Allowances and deductions">
        <Table
          head={[{ label: 'Name' }, { label: 'Kind' }, { label: 'Amount' }]}
          rows={(components.data ?? []).map((c) => ({
            key: c.id,
            cells: [
              c.name,
              c.kind === 'ALLOWANCE' ? 'Allowance' : 'Deduction',
              c.method === 'FIXED' ? c.value : `${c.value}% of basic`,
            ],
          }))}
        />
        {prepare && (
          <MiniForm
            fields={[
              { name: 'name', label: 'Name' },
              { name: 'kind', label: 'Kind', options: KINDS },
              {
                name: 'method',
                label: 'Worked out as',
                options: [
                  { value: 'FIXED', label: 'A fixed amount' },
                  { value: 'PERCENT_OF_BASIC', label: 'Percent of basic salary' },
                ],
              },
              { name: 'value', label: 'Amount or percent' },
            ]}
            submit="Add"
            onSubmit={async (v) => {
              await post('/payroll/components', v);
              components.reload();
            }}
          />
        )}
      </Panel>
      <Panel title="Salary structures">
        <Table
          head={[{ label: 'Name' }, { label: 'Includes' }]}
          rows={(structures.data ?? []).map((s) => ({
            key: s.id,
            cells: [s.name, s.componentIds.map(named).join(', ') || '—'],
          }))}
        />
        {prepare && (
          <MiniForm
            fields={[
              { name: 'name', label: 'Structure name' },
              { name: 'includes', label: 'Includes (names, separated by ;)' },
            ]}
            submit="Add structure"
            onSubmit={async (v) => {
              const names = v.includes
                .split(';')
                .map((n) => n.trim().toLowerCase())
                .filter(Boolean);
              const ids = names.map(
                (n) => components.data?.find((c) => c.name.toLowerCase() === n)?.id,
              );
              if (ids.some((x) => !x))
                throw new Error('One of those names is not in the list above');
              await post('/payroll/structures', { name: v.name, componentIds: ids });
              structures.reload();
            }}
          />
        )}
      </Panel>
      <Panel title="Basic salaries" description="A change is added from a date; history stays.">
        <Table
          head={[
            { label: 'Staff' },
            { label: 'From' },
            { label: 'Structure' },
            { label: 'Basic', end: true },
          ]}
          rows={(salaries.data ?? []).map((s) => ({
            key: s.id,
            cells: [s.staffName, s.effectiveFrom, s.structure ?? '—', s.basic],
          }))}
        />
        {prepare && (
          <MiniForm
            fields={[
              { name: 'staffId', label: 'Staff member', options: staff },
              { name: 'basic', label: 'Basic salary a month' },
              { name: 'effectiveFrom', label: 'From', type: 'date' },
              {
                name: 'structureId',
                label: 'Structure (optional)',
                options: (structures.data ?? []).map((s) => ({ value: s.id, label: s.name })),
              },
            ]}
            submit="Set salary"
            onSubmit={async (v) => {
              await post('/payroll/salaries', { ...v, structureId: v.structureId || null });
              salaries.reload();
            }}
          />
        )}
      </Panel>
    </div>
  );
}

function Run({ id, onChanged }) {
  const { me } = useAuth();
  const can = (p) => me.permissions.includes(p);
  const run = useApi(`/payroll/runs/${id}`);
  const report = useApi(`/payroll/runs/${id}/report`);
  const action = useAction(run.reload, report.reload, onChanged);
  const [paying, setPaying] = useState(null);
  const r = run.data;
  if (!r) return <p className="text-sm text-muted">Loading…</p>;
  const step = (name) =>
    action
      .run(`/payroll/runs/${id}/${name}`, { method: 'POST', body: { version: r.version } })
      .catch(() => {});
  const refresh = () => {
    run.reload();
    report.reload();
    onChanged();
  };
  const draft = r.status === 'DRAFT';
  const chosen = r.payslips.find((p) => p.id === paying);

  return (
    <Panel
      title={`Payroll ${r.periodStart.slice(0, 7)} · ${r.net} ${r.currency}`}
      actions={
        <>
          <StatusBadge {...STATE[r.status]} />
          {draft && can('payroll.prepare') && (
            <>
              <Button size="sm" variant="secondary" onClick={() => step('recalculate')}>
                Recalculate
              </Button>
              <Button size="sm" variant="secondary" onClick={() => step('cancel')}>
                Cancel payroll
              </Button>
            </>
          )}
          {draft && can('payroll.approve') && (
            <Button size="sm" onClick={() => step('approve')}>
              Approve
            </Button>
          )}
          {r.status === 'APPROVED' && can('payroll.approve') && (
            <>
              <Button size="sm" variant="secondary" onClick={() => step('reopen')}>
                Reopen
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  window.confirm('Finalise this payroll? It cannot be changed afterwards.') &&
                  step('finalize')
                }
              >
                Finalise
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="space-y-3">
        {action.error && <Alert>{action.error}</Alert>}
        <Table
          head={[
            { label: 'Staff' },
            { label: 'Basic', end: true },
            { label: 'Added and taken off' },
            { label: 'Net', end: true },
            { label: 'Paid', end: true },
          ]}
          rows={r.payslips.map((p) => ({
            key: p.id,
            cells: [
              `${p.staffName} (${p.employeeNo})`,
              p.basic,
              p.lines
                .map((l) => `${l.name} ${l.kind === 'DEDUCTION' ? '−' : '+'}${l.amount}`)
                .join(', ') || '—',
              p.net,
              r.status === 'FINALIZED' && can('payroll.pay') ? (
                <Button key="p" size="sm" variant="secondary" onClick={() => setPaying(p.id)}>
                  {p.paid}
                </Button>
              ) : (
                p.paid
              ),
            ],
          }))}
        />
        {draft && can('payroll.prepare') && (
          <MiniForm
            fields={[
              {
                name: 'staffId',
                label: 'One-off item for',
                options: r.payslips.map((p) => ({ value: p.staffId, label: p.staffName })),
              },
              { name: 'name', label: 'What it is' },
              { name: 'kind', label: 'Kind', options: KINDS },
              { name: 'amount', label: 'Amount' },
            ]}
            submit="Add item"
            onSubmit={async (v) => {
              await post(`/payroll/runs/${id}/inputs`, v);
              refresh();
            }}
          />
        )}
        {chosen && (
          <>
            <h3 className="text-sm font-semibold">Record a payment to {chosen.staffName}</h3>
            <MiniForm
              key={chosen.id}
              fields={[
                { name: 'amount', label: 'Amount (negative takes back)' },
                { name: 'method', label: 'Method', options: METHODS },
                { name: 'paidOn', label: 'Date paid', type: 'date' },
                { name: 'reference', label: 'Reference (optional)' },
                { name: 'reason', label: 'Reason (to take back)' },
              ]}
              submit="Record payment"
              onSubmit={async (v) => {
                await post(`/payroll/payslips/${chosen.id}/payments`, v);
                refresh();
              }}
            />
          </>
        )}
        {report.data && (
          <>
            <h3 className="text-sm font-semibold">By department</h3>
            <Table
              head={[
                { label: 'Department' },
                { label: 'Staff', end: true },
                { label: 'Net', end: true },
                { label: 'Paid', end: true },
              ]}
              rows={report.data.departments.map((d) => ({
                key: d.department,
                cells: [d.department, d.employees, d.net, d.paid],
              }))}
            />
          </>
        )}
      </div>
    </Panel>
  );
}

export function PayrollRuns() {
  const { me } = useAuth();
  const runs = useApi('/payroll/runs');
  const [open, setOpen] = useState(null);
  const [warnings, setWarnings] = useState([]);
  return (
    <div className="space-y-3">
      {me.permissions.includes('payroll.prepare') && (
        <Panel title="Calculate a month">
          <MiniForm
            fields={[{ name: 'month', label: 'Month', type: 'month' }]}
            submit="Calculate"
            onSubmit={async (v) => {
              const { data } = await post('/payroll/runs', v);
              setWarnings(data.warnings ?? []);
              setOpen(data.id);
              runs.reload();
            }}
          />
          {warnings.map((w) => (
            <p key={w} className="mt-2 text-sm text-muted">
              {w}
            </p>
          ))}
        </Panel>
      )}
      <Panel title="Payrolls" bodyClassName="p-0">
        <Table
          empty="No payroll yet."
          head={[
            { label: 'Month' },
            { label: 'State' },
            { label: 'Staff', end: true },
            { label: 'Net', end: true },
          ]}
          rows={(runs.data ?? []).map((r) => ({
            key: r.id,
            cells: [
              <button
                key="m"
                type="button"
                className="text-primary underline"
                onClick={() => setOpen(r.id)}
              >
                {r.periodStart.slice(0, 7)}
              </button>,
              <StatusBadge key="s" {...STATE[r.status]} />,
              r.employees,
              `${r.net} ${r.currency}`,
            ],
          }))}
        />
      </Panel>
      {open && <Run key={open} id={open} onChanged={runs.reload} />}
    </div>
  );
}
