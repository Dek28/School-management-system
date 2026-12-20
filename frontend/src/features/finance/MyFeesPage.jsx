import { useState } from 'react';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { EmptyState, ErrorState, LoadingBlock } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { INVOICE_STATE, LinkButton, PAYMENT_STATUS, Table, money } from './common.jsx';
import { Receipt } from './Receipt.jsx';

/** One student's invoices and payments (shared with the portal). */
export function StatementPanel({ statement: s, onReceipt }) {
  return (
    <Panel
      title={s.student.name}
      description={`To pay: ${money(s.totals.due, s.currency)} · billed ${money(s.totals.billed)} · paid ${money(s.totals.paid)}`}
      bodyClassName="p-0"
    >
      <Table
        head={[
          { label: 'Invoice' },
          { label: 'Due' },
          { label: 'Total', end: true },
          { label: 'Balance', end: true },
          { label: 'State' },
        ]}
        empty="Nothing billed yet."
        rows={s.invoices.map((i) => ({
          key: i.id,
          cells: [
            i.number,
            i.dueDate,
            money(i.total),
            money(i.balance),
            <StatusBadge key="s" {...INVOICE_STATE[i.state]} />,
          ],
        }))}
      />
      {s.payments.length > 0 && (
        <Table
          head={[
            { label: 'Payment' },
            { label: 'Date' },
            { label: 'Amount', end: true },
            { label: 'Status' },
            { label: 'Receipt' },
          ]}
          rows={s.payments.map((p) => ({
            key: p.id,
            cells: [
              p.method,
              p.paidOn,
              money(p.amount),
              <StatusBadge key="s" {...PAYMENT_STATUS[p.status]} />,
              p.receiptNumber && (
                <LinkButton onClick={() => onReceipt(p)}>{p.receiptNumber}</LinkButton>
              ),
            ],
          }))}
        />
      )}
    </Panel>
  );
}

/** What a parent owes and has paid, for their own verified children only. */
export function MyFeesPage() {
  const { me } = useAuth();
  const mine = useApi('/finance/mine');
  const [receipt, setReceipt] = useState(null);

  return (
    <>
      <PageHeader title="School fees" description="Invoices and payments for your children." />
      {mine.loading && !mine.data && <LoadingBlock />}
      {mine.error && <ErrorState error={mine.error} onRetry={mine.reload} />}
      {mine.data?.length === 0 && (
        <EmptyState title="No children linked">
          Ask the school to verify your link to your child.
        </EmptyState>
      )}
      <div className="space-y-4">
        {(mine.data ?? []).map((s) => (
          <StatementPanel key={s.student.id} statement={s} onReceipt={setReceipt} />
        ))}
      </div>
      <Receipt
        payment={receipt}
        schoolName={me.activeSchool?.name}
        onClose={() => setReceipt(null)}
      />
    </>
  );
}
