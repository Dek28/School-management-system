import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Input } from '../../components/ui/Field.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { Table, useAction } from '../finance/common.jsx';

const KIND = { OVERDUE: 'Late return', LOST: 'Lost book', DAMAGED: 'Damaged book' };

export function MyLoans() {
  const mine = useApi('/library/mine');
  return (
    <div className="space-y-3">
      <Panel title="Loans" bodyClassName="p-0">
        <Table
          empty="Nothing borrowed."
          head={[{ label: 'Book' }, { label: 'Borrower' }, { label: 'Lent' }, { label: 'State' }]}
          rows={(mine.data?.loans ?? []).map((l) => ({
            key: l.id,
            cells: [
              l.title,
              l.borrower,
              l.loanedOn,
              l.status === 'OPEN' ? (
                <span key="s">
                  Due {l.dueOn} {l.overdue && <StatusBadge tone="danger" label="Overdue" />}
                </span>
              ) : (
                l.status.toLowerCase()
              ),
            ],
          }))}
        />
      </Panel>
      {mine.data?.fines.length > 0 && (
        <Panel title="Fines" bodyClassName="p-0">
          <Table
            head={[{ label: 'Book' }, { label: 'For' }, { label: 'Amount', end: true }]}
            rows={mine.data.fines.map((f) => ({
              key: f.id,
              cells: [f.title, `${KIND[f.kind]} · ${f.status.toLowerCase()}`, f.amount],
            }))}
          />
        </Panel>
      )}
    </div>
  );
}

export function Reservations() {
  const list = useApi('/library/reservations');
  const action = useAction(list.reload);
  return (
    <Panel
      title="Waiting list"
      description="In order. Reserve from the lending screen."
      bodyClassName="p-0"
    >
      {action.error && <Alert>{action.error}</Alert>}
      <Table
        empty="Nobody is waiting."
        head={[{ label: 'Title' }, { label: 'Borrower' }, { label: 'Since' }, { label: '' }]}
        rows={(list.data ?? []).map((r) => ({
          key: r.id,
          cells: [
            r.title,
            r.borrower,
            r.createdAt.slice(0, 10),
            <Button
              key="c"
              size="sm"
              variant="secondary"
              onClick={() =>
                action
                  .run(`/library/reservations/${r.id}/cancel`, { method: 'POST', body: {} })
                  .catch(() => {})
              }
            >
              Cancel
            </Button>,
          ],
        }))}
      />
    </Panel>
  );
}

export function Fines() {
  const { me } = useAuth();
  const manage = me.permissions.includes('library.manage');
  const list = useApi('/library/fines');
  const action = useAction(list.reload);
  const settle = (f, outcome, note) =>
    action
      .run(`/library/fines/${f.id}/settle`, {
        method: 'POST',
        body: { version: f.version, outcome, note },
      })
      .catch(() => {});

  return (
    <Panel
      title="Library fines"
      description="Recorded here only. They are not added to school fee invoices."
      bodyClassName="p-0"
    >
      {action.error && <Alert>{action.error}</Alert>}
      <Table
        empty="No fines."
        head={[
          { label: 'Borrower' },
          { label: 'Book' },
          { label: 'For' },
          { label: 'Amount', end: true },
          { label: '' },
        ]}
        rows={(list.data ?? []).map((f) => ({
          key: f.id,
          cells: [
            f.borrower,
            f.title,
            KIND[f.kind],
            f.amount,
            f.status === 'OPEN' ? (
              <span key="a" className="flex gap-2">
                <Button size="sm" onClick={() => settle(f, 'PAID', null)}>
                  Paid
                </Button>
                {manage && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const note = window.prompt('Why is this fine waived?');
                      if (note) settle(f, 'WAIVED', note);
                    }}
                  >
                    Waive
                  </Button>
                )}
              </span>
            ) : (
              f.status.toLowerCase()
            ),
          ],
        }))}
      />
    </Panel>
  );
}

const RULES = [
  ['loanDays', 'Loan length in days'],
  ['maxLoans', 'Books per borrower'],
  ['maxRenewals', 'Renewals allowed'],
  ['finePerDay', 'Fine per day late'],
];

function Rules({ settings }) {
  const [form, setForm] = useState(settings.data);
  const action = useAction(settings.reload);
  const [saved, setSaved] = useState(false);
  async function save(e) {
    e.preventDefault();
    setSaved(false);
    try {
      await action.run('/library/settings', {
        method: 'PUT',
        body: {
          version: settings.data.version,
          loanDays: Number(form.loanDays),
          maxLoans: Number(form.maxLoans),
          maxRenewals: Number(form.maxRenewals),
          finePerDay: String(form.finePerDay),
        },
      });
      setSaved(true);
    } catch (err) {
      action.setError(err.message);
    }
  }
  return (
    <Panel title="Lending rules">
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-4">
        {RULES.map(([k, label]) => (
          <FormField key={k} label={label}>
            {(a) => (
              <Input
                {...a}
                value={form[k]}
                onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))}
              />
            )}
          </FormField>
        ))}
        <div className="space-y-2 sm:col-span-4">
          {action.error && <Alert>{action.error}</Alert>}
          {saved && <Alert kind="success">Saved.</Alert>}
          <Button type="submit">Save rules</Button>
        </div>
      </form>
    </Panel>
  );
}

export function Overview({ settings }) {
  const { me } = useAuth();
  const report = useApi('/library/reports');
  const r = report.data;
  const figures = r
    ? [
        ['Titles', r.titles],
        ['Copies on the shelf', r.copies.AVAILABLE ?? 0],
        ['Copies on loan', r.copies.ON_LOAN ?? 0],
        ['Overdue loans', r.overdue],
        ['Copies lost', r.copies.LOST ?? 0],
        ['Open fines', r.fines.OPEN?.total ?? '0.00'],
        ['Records to reconcile', r.needsReview],
      ]
    : [];
  return (
    <div className="space-y-3">
      <Panel title="Inventory" bodyClassName="p-0">
        <Table
          head={[{ label: 'Measure' }, { label: 'Value', end: true }]}
          rows={figures.map(([label, value]) => ({ key: label, cells: [label, value] }))}
        />
      </Panel>
      <Panel title="Most borrowed" bodyClassName="p-0">
        <Table
          head={[{ label: 'Title' }, { label: 'Loans', end: true }]}
          rows={(r?.popular ?? []).map((p) => ({ key: p.id, cells: [p.title, p.loans] }))}
        />
      </Panel>
      {me.permissions.includes('library.manage') && settings.data && (
        <Rules key={settings.data.version} settings={settings} />
      )}
    </div>
  );
}
