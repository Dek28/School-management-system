import { useState } from 'react';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { EntityDialog } from '../academics/forms.jsx';
import { LinkButton, Table, money, useAction } from './common.jsx';

const when = (v) => (v ? new Date(v).toLocaleString() : '—');

export function CashTab({ setup }) {
  const list = useApi('/finance/cash-sessions');
  const action = useAction(list.reload);
  const [dialog, setDialog] = useState(null);
  const open = (list.data ?? []).find((s) => s.mine && !s.closedAt);

  return (
    <div className="space-y-3">
      {!open && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setDialog({ kind: 'open' })}>
            Open my till
          </Button>
        </div>
      )}
      <Alert>{action.error || list.error?.message}</Alert>
      <Panel
        title="Cash sessions"
        description="Cash payments, refunds and reversals you record while your till is open are counted in it."
        bodyClassName="p-0"
      >
        <Table
          head={[
            { label: 'Cashier' },
            { label: 'Opened' },
            { label: 'Closed' },
            { label: 'Expected', end: true },
            { label: 'Counted', end: true },
            { label: 'Difference', end: true },
            { label: 'Actions' },
          ]}
          empty={list.loading ? 'Loading…' : 'No cash sessions.'}
          rows={(list.data ?? []).map((s) => ({
            key: s.id,
            cells: [
              s.cashier,
              when(s.openedAt),
              when(s.closedAt),
              money(s.expected, setup?.currency),
              money(s.counted),
              <span key="d">
                {money(s.difference)}
                {s.note && <span className="block text-xs text-muted">{s.note}</span>}
              </span>,
              !s.closedAt && (
                <LinkButton onClick={() => setDialog({ kind: 'close', s })}>Close</LinkButton>
              ),
            ],
          }))}
        />
      </Panel>
      <EntityDialog
        open={dialog?.kind === 'open'}
        title="Open my till"
        fields={[{ name: 'openingFloat', label: 'Cash in the till now', required: true }]}
        onClose={() => setDialog(null)}
        onSubmit={(body) => action.run('/finance/cash-sessions', { method: 'POST', body })}
      />
      <EntityDialog
        open={dialog?.kind === 'close'}
        title="Close the till"
        description={`Expected: ${dialog?.s?.expected ?? ''}`}
        fields={[
          { name: 'countedAmount', label: 'Cash counted', required: true },
          {
            name: 'note',
            label: 'Explanation',
            nullable: true,
            hint: 'Needed when the count differs from what is expected',
          },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={(body) =>
          action.run(`/finance/cash-sessions/${dialog.s.id}/close`, {
            method: 'POST',
            body: { note: null, ...body, version: dialog.s.version },
          })
        }
      />
    </div>
  );
}
