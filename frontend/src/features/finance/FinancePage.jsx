import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { PageHeader } from '../../components/ui/Panel.jsx';
import { PaymentsTab } from './PaymentsTab.jsx';
import { InvoicesTab } from './InvoicesTab.jsx';
import { FeesTab } from './FeesTab.jsx';
import { ExpensesTab } from './ExpensesTab.jsx';
import { CashTab } from './CashTab.jsx';
import { ReportsTab } from './ReportsTab.jsx';
import { SetupTab } from './SetupTab.jsx';

/** Years, terms, grades and classes as downloaded to this device. */
function useAcademics() {
  const { db } = useOffline();
  const [data, setData] = useState({ years: [], terms: [], grades: [], classes: [] });
  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(async () => {
      const config = await db.schoolConfig.toArray();
      const of = (type) => config.filter((c) => c.entityType === type);
      const grades = of('academic.grade').sort((a, b) => a.sequence - b.sequence);
      const names = new Map(grades.map((g) => [g.id, g.name]));
      return {
        years: of('academic.year'),
        terms: of('academic.term'),
        grades,
        classes: of('academic.class')
          .map((c) => ({ ...c, name: `${names.get(c.gradeLevelId) ?? ''} – ${c.name}` }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    }).subscribe({ next: setData, error: () => {} });
    return () => sub.unsubscribe();
  }, [db]);
  return data;
}

export function FinancePage() {
  const { me } = useAuth();
  const online = !me.offlineSession;
  const can = (...p) => p.some((x) => me.permissions.includes(x));
  const academics = useAcademics();
  const setup = useApi(online ? '/finance/setup' : null);
  // Only taking cash works without a connection.
  const tabs = [
    { key: 'payments', label: 'Payments', show: can('payments.create', 'finance.read') },
    { key: 'invoices', label: 'Invoices', show: online && can('finance.read') },
    { key: 'fees', label: 'Fees', show: online && can('finance.read') },
    {
      key: 'expenses',
      label: 'Expenses',
      show: online && can('expenses.record', 'expenses.approve'),
    },
    { key: 'cash', label: 'Cash till', show: online && can('payments.create') },
    { key: 'reports', label: 'Reports', show: online && can('finance.reports.read') },
    { key: 'setup', label: 'Setup', show: online && can('finance.manage') },
  ].filter((t) => t.show);
  const [tab, setTab] = useState('payments');
  const current = tabs.some((t) => t.key === tab) ? tab : tabs[0]?.key;
  const props = { setup: setup.data, reloadSetup: setup.reload, academics };

  return (
    <>
      <PageHeader
        title="Finance"
        description="Confirmed payments are never edited or deleted; mistakes are reversed with a reason."
      />
      <div
        role="tablist"
        className="mb-3 flex gap-1 overflow-x-auto border-b border-line print:hidden"
      >
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={current === t.key}
            onClick={() => setTab(t.key)}
            className={`border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap ${
              current === t.key ? 'border-primary text-primary' : 'border-transparent text-muted'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <Alert>{setup.error?.message}</Alert>
      {current === 'payments' && <PaymentsTab {...props} />}
      {current === 'invoices' && <InvoicesTab {...props} />}
      {current === 'fees' && <FeesTab {...props} />}
      {current === 'expenses' && <ExpensesTab {...props} />}
      {current === 'cash' && <CashTab {...props} />}
      {current === 'reports' && <ReportsTab />}
      {current === 'setup' && <SetupTab {...props} />}
    </>
  );
}
