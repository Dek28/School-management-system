import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader } from '../../components/ui/Panel.jsx';
import { LoadingBlock } from '../../components/ui/States.jsx';
import { useApi } from '../../hooks/useApi.js';
import { useTimetable } from './useTimetable.js';
import { WeekTab } from './WeekTab.jsx';
import { SubstitutionsTab } from './SubstitutionsTab.jsx';
import { SetupTab } from './SetupTab.jsx';

export function TimetablePage() {
  const { me } = useAuth();
  const data = useTimetable();
  const canEdit = me.permissions.includes('timetable.manage') && !me.offlineSession;
  // Lists for the scheduling forms; only schedulers may load them.
  const options = useApi(canEdit ? '/timetable/options' : null);
  const [tab, setTab] = useState('week');
  const tabs = [
    { key: 'week', label: 'Weekly timetable' },
    { key: 'substitutions', label: 'Substitutions' },
    ...(canEdit ? [{ key: 'setup', label: 'Setup' }] : []),
  ];

  return (
    <>
      <PageHeader title="Timetable" description="Available offline once synchronised." />
      <div role="tablist" className="mb-3 flex gap-1 border-b border-line print:hidden">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`border-b-2 px-3 py-2 text-sm font-medium ${
              tab === t.key ? 'border-primary text-primary' : 'border-transparent text-muted'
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
          {tab === 'week' && <WeekTab data={data} options={options.data} canEdit={canEdit} />}
          {tab === 'substitutions' && (
            <SubstitutionsTab data={data} options={options.data} canEdit={canEdit} />
          )}
          {tab === 'setup' && canEdit && <SetupTab data={data} />}
        </>
      )}
    </>
  );
}
