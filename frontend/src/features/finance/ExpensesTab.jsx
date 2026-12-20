import { useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { apiDownload, apiUpload } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';
import { LinkButton, Table, localToday, money, useAction } from './common.jsx';

const STATUS = {
  PENDING: { tone: 'warning', label: 'Waiting for approval' },
  APPROVED: { tone: 'success', label: 'Approved' },
  REJECTED: { tone: 'danger', label: 'Rejected' },
  VOID: { tone: 'neutral', label: 'Void' },
};

export function ExpensesTab({ setup, reloadSetup }) {
  const { me } = useAuth();
  const can = (p) => me.permissions.includes(p);
  const list = useApi('/finance/expenses');
  const action = useAction(list.reload, reloadSetup);
  const [dialog, setDialog] = useState(null);
  const file = useRef(null);
  const target = useRef(null);
  const decide = (e, decision, note = null) =>
    action.run(`/finance/expenses/${e.id}/decision`, {
      method: 'POST',
      body: { version: e.version, decision, note },
    });

  async function upload(event) {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) return;
    action.setError('');
    try {
      await apiUpload(
        `/finance/expenses/${target.current}/file?name=${encodeURIComponent(chosen.name)}`,
        { method: 'PUT', body: chosen },
      );
      list.reload();
    } catch (err) {
      action.setError(err.message);
    }
  }

  return (
    <div className="space-y-3">
      {can('expenses.record') && (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'category' })}>
            Add category
          </Button>
          <Button
            size="sm"
            onClick={() => setDialog({ kind: 'expense' })}
            disabled={!setup?.expenseCategories.length}
          >
            Record expense
          </Button>
        </div>
      )}
      <Alert>{action.error || list.error?.message}</Alert>
      <input
        ref={file}
        type="file"
        accept=".pdf,image/*"
        className="hidden"
        aria-label="Supporting document"
        onChange={upload}
      />
      <Panel title="Expenses" bodyClassName="p-0">
        <Table
          head={[
            { label: 'Date' },
            { label: 'Paid to' },
            { label: 'Category' },
            { label: 'Amount', end: true },
            { label: 'Status' },
            { label: 'Actions' },
          ]}
          empty={list.loading ? 'Loading…' : 'No expenses.'}
          rows={(list.data ?? []).map((e) => ({
            key: e.id,
            cells: [
              e.spentOn,
              <span key="p">
                {e.payee}
                <span className="block text-xs text-muted">{e.description}</span>
              </span>,
              `${e.category} · ${e.method}`,
              money(e.amount),
              <span key="s">
                <StatusBadge {...STATUS[e.status]} />
                {e.decisionNote && (
                  <span className="block text-xs text-muted">{e.decisionNote}</span>
                )}
              </span>,
              <span key="a">
                {e.files.map((f) => (
                  <LinkButton
                    key={f.id}
                    onClick={() => apiDownload(`/finance/expenses/files/${f.id}`, f.name)}
                  >
                    {f.name}
                  </LinkButton>
                ))}
                {can('expenses.record') && (
                  <LinkButton
                    onClick={() => {
                      target.current = e.id;
                      file.current.click();
                    }}
                  >
                    Attach
                  </LinkButton>
                )}
                {can('expenses.approve') && e.status === 'PENDING' && (
                  <>
                    {e.createdById !== me.user.id && (
                      <LinkButton onClick={() => decide(e, 'APPROVE').catch(() => {})}>
                        Approve
                      </LinkButton>
                    )}
                    <LinkButton danger onClick={() => setDialog({ kind: 'REJECT', e })}>
                      Reject
                    </LinkButton>
                  </>
                )}
                {can('expenses.approve') && e.status === 'APPROVED' && (
                  <LinkButton danger onClick={() => setDialog({ kind: 'VOID', e })}>
                    Void
                  </LinkButton>
                )}
              </span>,
            ],
          }))}
        />
      </Panel>
      <EntityDialog
        open={dialog?.kind === 'category'}
        title="Expense category"
        fields={[{ name: 'name', label: 'Name', required: true, maxLength: 80 }]}
        onClose={() => setDialog(null)}
        onSubmit={(body) => action.run('/finance/expense-categories', { method: 'POST', body })}
      />
      <EntityDialog
        open={dialog?.kind === 'expense'}
        title="Record expense"
        fields={[
          {
            name: 'categoryId',
            label: 'Category',
            type: 'select',
            required: true,
            emptyLabel: 'Choose',
            options: (setup?.expenseCategories ?? []).map((c) => ({ value: c.id, label: c.name })),
          },
          {
            name: 'methodId',
            label: 'Paid by',
            type: 'select',
            required: true,
            emptyLabel: 'Choose',
            options: (setup?.methods ?? [])
              .filter((m) => !m.archived)
              .map((m) => ({ value: m.id, label: m.name })),
          },
          { name: 'amount', label: `Amount (${setup?.currency ?? ''})`, required: true },
          { name: 'spentOn', label: 'Date', type: 'date', required: true, default: localToday() },
          { name: 'payee', label: 'Paid to', required: true, maxLength: 150 },
          { name: 'description', label: 'What for', required: true, maxLength: 300 },
          { name: 'reference', label: 'Reference', nullable: true },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={(body) =>
          action.run('/finance/expenses', { method: 'POST', body: { reference: null, ...body } })
        }
      />
      <EntityDialog
        open={dialog?.kind === 'REJECT' || dialog?.kind === 'VOID'}
        title={dialog?.kind === 'VOID' ? 'Void expense' : 'Reject expense'}
        fields={[{ name: 'note', label: 'Reason', required: true, maxLength: 300 }]}
        onClose={() => setDialog(null)}
        onSubmit={(body) => decide(dialog.e, dialog.kind, body.note)}
      />
    </div>
  );
}
