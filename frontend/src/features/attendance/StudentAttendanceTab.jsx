import { Panel } from '../../components/ui/Panel.jsx';
import { AsyncContent } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { useApi } from '../../hooks/useApi.js';
import { fmtDay } from '../academics/common.js';
import { STUDENT_STATUS, addDays, percent, today } from './common.js';

/** One student's last 90 days, on their profile. */
export function StudentAttendanceTab({ s }) {
  const to = today();
  const state = useApi(`/attendance/students/${s.id}?from=${addDays(to, -90)}&to=${to}`);
  return (
    <AsyncContent state={state}>
      {(data) =>
        data && (
          <Panel
            title="Attendance, last 90 days"
            description={`Attendance ${percent(data.rate)} · ${Object.entries(STUDENT_STATUS)
              .map(([k, v]) => `${v.label} ${data.counts[k] ?? 0}`)
              .join(' · ')}`}
          >
            {data.records.length === 0 ? (
              <p className="text-sm text-muted">Nothing recorded.</p>
            ) : (
              <ul className="divide-y divide-line/60 text-sm">
                {data.records.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 py-1.5">
                    <span className="w-32">{fmtDay(r.date)}</span>
                    {r.session > 0 && <span className="text-muted">Period {r.session}</span>}
                    <StatusBadge
                      tone={STUDENT_STATUS[r.status].tone}
                      label={STUDENT_STATUS[r.status].label}
                    />
                    {r.remark && <span className="text-muted">{r.remark}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )
      }
    </AsyncContent>
  );
}
