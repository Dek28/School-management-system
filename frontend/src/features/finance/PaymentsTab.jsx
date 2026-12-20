import { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { toCents } from '@sms/shared';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { createRepository } from '../../offline/repository.js';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Input, Select } from '../../components/ui/Field.jsx';
import { FilterBar, Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { EntityDialog } from '../academics/forms.jsx';
import { SYNC_LABEL } from '../exams/common.js';
import {
  FLAG_LABEL,
  LinkButton,
  PAYMENT_STATUS,
  StudentPicker,
  Table,
  localToday,
  money,
  useAction,
  useStudents,
} from './common.jsx';
import { Receipt } from './Receipt.jsx';
import { offlineProblem } from './offlineRules.js';

const blank = () => ({
  studentId: '',
  methodId: '',
  amount: '',
  paidOn: localToday(),
  reference: '',
  payerName: '',
});

/** Payments taken on this device without a connection, with what became of each. */
function useProvisional() {
  const { db } = useOffline();
  const [state, setState] = useState({ rows: [], settings: null });
  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(async () => {
      const [rows, config, ops] = await Promise.all([
        db.paymentsProvisional.toArray(),
        db.schoolConfig.toArray(),
        db.outbox.where('entityType').equals('payment.provisional').toArray(),
      ]);
      const errors = new Map(ops.filter((o) => o.lastError).map((o) => [o.entityId, o.lastError]));
      return {
        settings: config.find((c) => c.entityType === 'finance.settings') ?? null,
        rows: rows
          .map((r) => ({ ...r, error: errors.get(r.id) }))
          .sort((a, b) => (b.createdAtLocal ?? 0) - (a.createdAtLocal ?? 0)),
      };
    }).subscribe({ next: setState, error: () => {} });
    return () => sub.unsubscribe();
  }, [db]);
  return state;
}

export function PaymentsTab({ setup }) {
  const { me } = useAuth();
  const { db, profile, syncNow } = useOffline();
  const students = useStudents();
  const provisional = useProvisional();
  const online = !me.offlineSession;
  const can = (p) => me.permissions.includes(p);
  const [form, setForm] = useState(blank);
  const [status, setStatus] = useState('');
  const [receipt, setReceipt] = useState(null);
  const [dialog, setDialog] = useState(null); // { kind, p }
  const [problem, setProblem] = useState('');
  // One key per filled-in form: pressing the button again cannot record the money twice.
  const key = useRef(crypto.randomUUID());
  const list = useApi(
    online && can('finance.read') ? `/finance/payments${status ? `?status=${status}` : ''}` : null,
  );
  const action = useAction(list.reload, syncNow);
  // An offline payment reaching the server changes what the list above should show.
  const synced = provisional.rows.map((r) => `${r.id}:${r._syncState}:${r.status}`).join();
  const reload = list.reload;
  useEffect(() => {
    reload();
  }, [synced, reload]);
  const method = setup?.methods.find((m) => m.id === form.methodId);
  const set = (name) => (value) => {
    key.current = crypto.randomUUID();
    setForm((f) => ({ ...f, [name]: value }));
    setProblem('');
  };
  const studentName = (id) => students.find((s) => s.id === id)?.name ?? '';

  async function recordOnline() {
    if (!form.methodId) return setProblem('Choose a payment method');
    try {
      const saved = await action.run('/finance/payments', {
        method: 'POST',
        headers: { 'Idempotency-Key': key.current },
        body: { ...form, reference: form.reference || null, payerName: form.payerName || null },
      });
      setForm(blank());
      key.current = crypto.randomUUID();
      setReceipt(saved);
    } catch {
      /* shown by useAction */
    }
    return undefined;
  }

  async function recordOffline() {
    const today = localToday();
    const taken = provisional.rows
      .filter((r) => r.paidOn === today && r.status !== 'REJECTED')
      .reduce((t, r) => t + toCents(r.amount), 0n);
    const why = offlineProblem(provisional.settings, taken, form.amount);
    if (why) return setProblem(why);
    const id = crypto.randomUUID();
    const repo = createRepository(db, {
      table: 'paymentsProvisional',
      entityType: 'payment.provisional',
      deviceId: profile.deviceId,
    });
    const { record } = await repo.create({
      id,
      studentId: form.studentId,
      amount: form.amount,
      paidOn: today,
      provisionalRef: `LOCAL-${today.replaceAll('-', '')}-${id.slice(0, 6).toUpperCase()}`,
      payerName: form.payerName || null,
      note: null,
      status: 'PENDING_CONFIRMATION',
    });
    setForm(blank());
    setReceipt(record);
    syncNow();
    return undefined;
  }

  function submit(e) {
    e.preventDefault();
    setProblem('');
    if (!form.studentId) return setProblem('Choose a student');
    return online ? recordOnline() : recordOffline();
  }

  const decide = (p, path, body) =>
    action.run(`/finance/payments/${p.id}/${path}`, { method: 'POST', body });
  const attempt = (p, path, body) => decide(p, path, body).catch(() => {});
  const methods = setup?.methods.filter((m) => !m.archived) ?? [];
  const text = (name, label, props = {}) => (
    <FormField label={label} required={props.required}>
      {(a) => (
        <Input {...a} {...props} value={form[name]} onChange={(e) => set(name)(e.target.value)} />
      )}
    </FormField>
  );

  function actionsFor(p) {
    const confirmed = p.status === 'CONFIRMED';
    const pending = p.status === 'PENDING_CONFIRMATION' && can('finance.manage');
    const credit = p.credit !== '0.00';
    return (
      <span key="x">
        {p.receiptNumber && <LinkButton onClick={() => setReceipt(p)}>Receipt</LinkButton>}
        {pending && (
          <>
            <LinkButton onClick={() => attempt(p, 'confirm', { version: p.version })}>
              Confirm
            </LinkButton>
            <LinkButton danger onClick={() => setDialog({ kind: 'reject', p })}>
              Reject
            </LinkButton>
          </>
        )}
        {confirmed && credit && can('payments.create') && (
          <LinkButton onClick={() => attempt(p, 'allocate', {})}>Allocate</LinkButton>
        )}
        {confirmed && can('finance.manage') && p.allocations.length > 0 && (
          <LinkButton onClick={() => setDialog({ kind: 'release', p })}>Release</LinkButton>
        )}
        {confirmed && credit && can('payments.reverse') && (
          <LinkButton onClick={() => setDialog({ kind: 'refund', p })}>Refund</LinkButton>
        )}
        {confirmed && p.refunds.length === 0 && can('payments.reverse') && (
          <LinkButton danger onClick={() => setDialog({ kind: 'reverse', p })}>
            Reverse
          </LinkButton>
        )}
      </span>
    );
  }

  return (
    <div className="space-y-3">
      {can('payments.create') && (
        <Panel
          title={online ? 'Record a payment' : 'Take cash without a connection'}
          description={
            online
              ? 'Recorded by hand: nothing is verified with a bank or mobile-money provider.'
              : 'A provisional receipt is given; the payment counts once the school confirms it.'
          }
        >
          <form onSubmit={submit} className="space-y-3" noValidate>
            <StudentPicker students={students} value={form.studentId} onChange={set('studentId')} />
            <div className="grid gap-2 sm:grid-cols-3">
              {online && (
                <FormField label="Method">
                  {(a) => (
                    <Select
                      {...a}
                      value={form.methodId}
                      onChange={(e) => set('methodId')(e.target.value)}
                    >
                      <option value="">Choose</option>
                      {methods.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
              )}
              {text('amount', `Amount${setup ? ` (${setup.currency})` : ''}`, {
                inputMode: 'decimal',
              })}
              {online && text('paidOn', 'Date paid', { type: 'date' })}
              {online &&
                text('reference', 'Transaction reference', {
                  required: method?.requiresReference,
                })}
              {text('payerName', 'Paid by')}
            </div>
            <Alert>{problem || action.error}</Alert>
            <Button type="submit" busy={action.busy}>
              {online ? 'Record payment' : 'Save provisional payment'}
            </Button>
          </form>
        </Panel>
      )}

      {provisional.rows.length > 0 && (
        <Panel title="Taken offline on this device" bodyClassName="p-0">
          <Table
            head={[
              { label: 'Receipt' },
              { label: 'Student' },
              { label: 'Amount', end: true },
              { label: 'State' },
              { label: 'Actions' },
            ]}
            rows={provisional.rows.map((r) => ({
              key: r.id,
              cells: [
                r.receiptNumber ?? r.provisionalRef,
                studentName(r.studentId),
                money(r.amount),
                <span key="s">
                  <StatusBadge
                    {...(r._syncState === 'CONFIRMED'
                      ? PAYMENT_STATUS[r.status]
                      : SYNC_LABEL[r._syncState])}
                  />
                  {r.error && <span className="block text-xs text-danger">{r.error}</span>}
                </span>,
                <LinkButton key="a" onClick={() => setReceipt(r)}>
                  Show receipt
                </LinkButton>,
              ],
            }))}
          />
        </Panel>
      )}

      {online && can('finance.read') && (
        <>
          <FilterBar>
            <Select
              aria-label="Filter by status"
              className="w-auto!"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All payments</option>
              {Object.entries(PAYMENT_STATUS).map(([value, s]) => (
                <option key={value} value={value}>
                  {s.label}
                </option>
              ))}
            </Select>
          </FilterBar>
          <Panel title="Payments" bodyClassName="p-0">
            <Alert>{list.error?.message}</Alert>
            <Table
              head={[
                { label: 'Receipt' },
                { label: 'Student' },
                { label: 'Method' },
                { label: 'Amount', end: true },
                { label: 'Status' },
                { label: 'Actions' },
              ]}
              empty={list.loading ? 'Loading…' : 'No payments.'}
              rows={(list.data ?? []).map((p) => ({
                key: p.id,
                cells: [
                  <span key="r">
                    {p.receiptNumber ?? p.provisionalRef}
                    <span className="block text-xs text-muted">{p.paidOn}</span>
                  </span>,
                  p.student?.name,
                  <span key="m">
                    {p.method}
                    {p.reference && <span className="block text-xs text-muted">{p.reference}</span>}
                  </span>,
                  <span key="a">
                    {money(p.amount)}
                    {p.credit !== '0.00' && (
                      <span className="block text-xs text-muted">{p.credit} not allocated</span>
                    )}
                  </span>,
                  <span key="s">
                    <StatusBadge {...PAYMENT_STATUS[p.status]} />
                    {p.reviewFlags.map((f) => (
                      <span key={f} className="block text-xs text-warning-ink">
                        {FLAG_LABEL[f] ?? f}
                      </span>
                    ))}
                  </span>,
                  actionsFor(p),
                ],
              }))}
            />
          </Panel>
        </>
      )}

      <EntityDialog
        open={dialog?.kind === 'reject' || dialog?.kind === 'reverse'}
        title={dialog?.kind === 'reject' ? 'Reject payment' : 'Reverse payment'}
        description="The payment stays on record with your reason. This cannot be undone."
        submitLabel={dialog?.kind === 'reject' ? 'Reject' : 'Reverse'}
        fields={[{ name: 'reason', label: 'Reason', required: true, maxLength: 300 }]}
        onClose={() => setDialog(null)}
        onSubmit={(body) =>
          decide(
            dialog.p,
            dialog.kind,
            dialog.kind === 'reject' ? { ...body, version: dialog.p.version } : body,
          )
        }
      />
      <EntityDialog
        open={dialog?.kind === 'release'}
        title="Release from an invoice"
        description="The money returns to the payment as credit."
        fields={[
          {
            name: 'invoiceId',
            label: 'Invoice',
            type: 'select',
            required: true,
            emptyLabel: 'Choose',
            options: (dialog?.p.allocations ?? []).map((a) => ({
              value: a.invoiceId,
              label: `${a.number} (${a.amount})`,
            })),
          },
          { name: 'amount', label: 'Amount', required: true },
          { name: 'reason', label: 'Reason', required: true, maxLength: 300 },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={(body) => decide(dialog.p, 'release', body)}
      />
      <EntityDialog
        open={dialog?.kind === 'refund'}
        title="Refund money"
        description={`Not allocated: ${dialog?.p.credit}`}
        fields={[
          { name: 'amount', label: 'Amount', required: true },
          {
            name: 'methodId',
            label: 'Given back by',
            type: 'select',
            required: true,
            emptyLabel: 'Choose',
            options: methods.map((m) => ({ value: m.id, label: m.name })),
          },
          { name: 'reference', label: 'Reference', nullable: true },
          { name: 'reason', label: 'Reason', required: true, maxLength: 300 },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={(body) => decide(dialog.p, 'refund', { reference: null, ...body })}
      />
      <Receipt
        payment={receipt}
        studentName={receipt && studentName(receipt.studentId)}
        currency={setup?.currency}
        schoolName={me.activeSchool?.name}
        onClose={() => setReceipt(null)}
      />
    </div>
  );
}
