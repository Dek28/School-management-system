import { useState } from 'react';
import { METHOD_KINDS } from '@sms/shared';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { EntityDialog } from '../academics/forms.jsx';
import { LinkButton, Table, money, title, useAction } from './common.jsx';

export function SetupTab({ setup, reloadSetup }) {
  const { syncNow } = useOffline();
  const action = useAction(reloadSetup, syncNow);
  const [dialog, setDialog] = useState(null);
  if (!setup) return null;
  const s = setup.settings;
  const approval = !s.expenseApprovalRequired
    ? 'no approval needed'
    : s.expenseApprovalThreshold
      ? `a second person approves above ${money(s.expenseApprovalThreshold)}`
      : 'a second person approves every expense';

  return (
    <div className="space-y-3">
      <Alert>{action.error}</Alert>
      <Panel
        title="Rules"
        actions={
          <Button size="sm" onClick={() => setDialog('settings')}>
            Change
          </Button>
        }
      >
        <ul className="text-sm">
          <li>
            Offline cash payments: {s.offlinePaymentsEnabled ? 'allowed' : 'not allowed'}
            {s.offlinePaymentLimit && ` · up to ${money(s.offlinePaymentLimit)} each`}
            {s.offlineDailyLimit && ` · ${money(s.offlineDailyLimit)} a day`}
          </li>
          <li>Expenses: {approval}</li>
        </ul>
      </Panel>
      <Panel
        title="Payment methods"
        actions={
          <Button size="sm" onClick={() => setDialog('method')}>
            Add method
          </Button>
        }
        bodyClassName="p-0"
      >
        <Table
          head={[
            { label: 'Name' },
            { label: 'Kind' },
            { label: 'Reference' },
            { label: 'Actions' },
          ]}
          rows={setup.methods.map((m) => ({
            key: m.id,
            cells: [
              `${m.name}${m.archived ? ' (not in use)' : ''}`,
              title(m.kind),
              m.requiresReference ? 'Required' : 'Optional',
              <LinkButton
                key="a"
                onClick={() =>
                  action
                    .run(`/finance/methods/${m.id}`, {
                      method: 'PATCH',
                      body: { version: m.version, archived: !m.archived },
                    })
                    .catch(() => {})
                }
              >
                {m.archived ? 'Use again' : 'Stop using'}
              </LinkButton>,
            ],
          }))}
        />
      </Panel>
      <EntityDialog
        open={dialog === 'settings'}
        title="Finance rules"
        initial={s}
        fields={[
          { name: 'offlinePaymentsEnabled', label: 'Allow cash offline', type: 'checkbox' },
          { name: 'offlinePaymentLimit', label: 'Offline limit per payment', nullable: true },
          { name: 'offlineDailyLimit', label: 'Offline limit per cashier per day', nullable: true },
          { name: 'expenseApprovalRequired', label: 'Expenses need approval', type: 'checkbox' },
          {
            name: 'expenseApprovalThreshold',
            label: 'Only above this amount',
            nullable: true,
            hint: 'Empty means every expense',
          },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={(body) =>
          action.run('/finance/settings', {
            method: 'PUT',
            body: {
              offlinePaymentLimit: null,
              offlineDailyLimit: null,
              expenseApprovalThreshold: null,
              ...body,
              version: s.version,
            },
          })
        }
      />
      <EntityDialog
        open={dialog === 'method'}
        title="Payment method"
        fields={[
          { name: 'name', label: 'Name', required: true, maxLength: 60 },
          { name: 'code', label: 'Short code', required: true, maxLength: 20 },
          {
            name: 'kind',
            label: 'Kind',
            type: 'select',
            required: true,
            emptyLabel: 'Choose',
            options: METHOD_KINDS.map((k) => ({ value: k, label: title(k) })),
          },
          { name: 'requiresReference', label: 'A reference is required', type: 'checkbox' },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={(body) => action.run('/finance/methods', { method: 'POST', body })}
      />
    </div>
  );
}
