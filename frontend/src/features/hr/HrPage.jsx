import { useSearchParams } from 'react-router';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader } from '../../components/ui/Panel.jsx';
import { HrSetup, LeaveDesk, MyLeave } from './Leave.jsx';
import { PayrollRuns, Salaries } from './Payroll.jsx';

/** Online only: nothing about leave decisions or pay is kept on the device. */
export function HrPage() {
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const can = (p) => me.permissions.includes(p);
  const tabs = [
    { key: 'me', label: 'My leave and pay', View: MyLeave },
    ...(can('leave.manage') || can('leave.approve')
      ? [{ key: 'leave', label: 'Leave requests', View: LeaveDesk }]
      : []),
    ...(can('leave.manage') ? [{ key: 'setup', label: 'Positions and leave', View: HrSetup }] : []),
    ...(can('payroll.read')
      ? [
          { key: 'salaries', label: 'Salaries', View: Salaries },
          { key: 'payroll', label: 'Payroll', View: PayrollRuns },
        ]
      : []),
  ];
  const tab = tabs.find((t) => t.key === params.get('tab')) ?? tabs[0];

  if (me.offlineSession) {
    return <p className="text-sm text-muted">Human resources and payroll need a connection.</p>;
  }
  return (
    <>
      <PageHeader title="Human resources" description="Leave, positions and payroll." />
      <div role="tablist" className="mb-3 flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab.key === t.key}
            onClick={() => setParams({ tab: t.key })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              tab.key === t.key ? 'border-primary text-primary' : 'border-transparent text-muted'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <tab.View />
    </>
  );
}
