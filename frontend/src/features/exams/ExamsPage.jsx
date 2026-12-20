import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader } from '../../components/ui/Panel.jsx';
import { LoadingBlock } from '../../components/ui/States.jsx';
import { useExams } from './useExams.js';
import { MarksTab } from './MarksTab.jsx';
import { ManageTab } from './ManageTab.jsx';
import { ApprovalTab } from './ApprovalTab.jsx';
import { ReportsTab } from './ReportsTab.jsx';
import { GradingTab } from './GradingTab.jsx';

export function ExamsPage() {
  const { me } = useAuth();
  const data = useExams();
  const online = !me.offlineSession;
  const can = (...p) => p.some((x) => me.permissions.includes(x));
  // Only mark entry works without a connection.
  const tabs = [
    { key: 'marks', label: 'Marks', show: true },
    { key: 'manage', label: 'Examinations', show: online && can('examinations.create') },
    {
      key: 'approval',
      label: 'Approval',
      show: online && can('results.review', 'results.approve', 'results.publish'),
    },
    { key: 'reports', label: 'Reports', show: online && can('results.read') },
    { key: 'grading', label: 'Grading rules', show: online && can('grading.manage') },
  ].filter((t) => t.show);
  const [tab, setTab] = useState('marks');
  const current = tabs.some((t) => t.key === tab) ? tab : 'marks';

  return (
    <>
      <PageHeader
        title="Examinations"
        description="Marks can be entered as drafts without a connection; approval needs one."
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
      {!data ? (
        <LoadingBlock />
      ) : (
        <>
          {current === 'marks' && <MarksTab data={data} />}
          {current === 'manage' && <ManageTab data={data} />}
          {current === 'approval' && <ApprovalTab />}
          {current === 'reports' && <ReportsTab data={data} />}
          {current === 'grading' && <GradingTab data={data} />}
        </>
      )}
    </>
  );
}
