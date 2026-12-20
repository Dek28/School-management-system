import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { PageHeader } from '../../components/ui/Panel.jsx';
import { EmptyState, LoadingBlock } from '../../components/ui/States.jsx';
import { readSetup } from './localRegister.js';
import { MarkTab } from './MarkTab.jsx';
import { ReportsTab } from './ReportsTab.jsx';
import { MyAttendance, StaffTab } from './StaffTab.jsx';
import { SettingsTab } from './SettingsTab.jsx';

const CLASS = ['attendance.mark', 'attendance.review', 'attendance.correct'];

export function AttendancePage() {
  const { me } = useAuth();
  const { db } = useOffline();
  const [setup, setSetup] = useState(null);
  const has = (...codes) => codes.some((c) => me.permissions.includes(c));
  const online = !me.offlineSession;
  const tabs = [
    { key: 'mark', label: 'Mark attendance', show: has(...CLASS) },
    { key: 'reports', label: 'Reports', show: has(...CLASS) && online },
    { key: 'staff', label: 'Staff', show: has('attendance.staff.read') && online },
    { key: 'settings', label: 'Rules', show: has('academics.manage') && online },
  ].filter((t) => t.show);
  const [chosen, setChosen] = useState(null);
  const tab = tabs.some((t) => t.key === chosen) ? chosen : tabs[0]?.key;

  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(() => readSetup(db)).subscribe({ next: setSetup, error: () => {} });
    return () => sub.unsubscribe();
  }, [db]);

  return (
    <>
      <PageHeader
        title="Attendance"
        description="Marking works without a connection and synchronises afterwards."
      />
      {online && <MyAttendance />}
      <div role="tablist" className="mb-3 flex gap-1 border-b border-line print:hidden">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setChosen(t.key)}
            className={`border-b-2 px-3 py-2 text-sm font-medium ${
              tab === t.key ? 'border-primary text-primary' : 'border-transparent text-muted'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {!tab ? (
        <EmptyState title="Reconnect to use this page" />
      ) : !setup ? (
        <LoadingBlock />
      ) : (
        <>
          {tab === 'mark' && <MarkTab setup={setup} />}
          {tab === 'reports' && <ReportsTab setup={setup} />}
          {tab === 'staff' && <StaffTab />}
          {tab === 'settings' && <SettingsTab />}
        </>
      )}
    </>
  );
}
