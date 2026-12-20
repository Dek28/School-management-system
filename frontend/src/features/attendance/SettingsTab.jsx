import { useState } from 'react';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { AsyncContent } from '../../components/ui/States.jsx';
import { api } from '../../services/apiClient.js';
import { useApi } from '../../hooks/useApi.js';
import { EntityDialog } from '../academics/forms.jsx';

const EXCUSED = {
  EXCLUDE: 'Left out of the percentage',
  PRESENT: 'Counted as attended',
  ABSENT: 'Counted as absent',
};

const FIELDS = [
  {
    name: 'periodsPerDay',
    label: 'Lesson periods per day',
    type: 'number',
    min: 0,
    max: 12,
    required: true,
    hint: '0 records attendance once a day.',
  },
  { name: 'lateCountsAsPresent', label: 'Late counts as attended', type: 'checkbox' },
  {
    name: 'excusedRule',
    label: 'Excused absences',
    type: 'select',
    required: true,
    options: Object.entries(EXCUSED).map(([value, label]) => ({ value, label })),
  },
  {
    name: 'lowThreshold',
    label: 'Low attendance below (%)',
    type: 'number',
    min: 0,
    max: 100,
    required: true,
  },
  {
    name: 'correctionWindowDays',
    label: 'Teachers may change attendance for (days)',
    type: 'number',
    min: 0,
    max: 366,
    required: true,
  },
  { name: 'approvalRequired', label: 'Attendance needs approval', type: 'checkbox' },
  {
    name: 'staffLateAfter',
    label: 'Staff are late after (HH:MM)',
    required: true,
    maxLength: 5,
  },
];

export function SettingsTab() {
  const settings = useApi('/attendance/settings');
  const { syncNow } = useOffline();
  const [editing, setEditing] = useState(false);
  return (
    <AsyncContent state={settings}>
      {(s) =>
        s && (
          <Panel
            title="Attendance rules"
            actions={
              <Button size="sm" onClick={() => setEditing(true)}>
                Change
              </Button>
            }
          >
            <ul className="space-y-1 text-sm">
              <li>
                {s.periodsPerDay ? `${s.periodsPerDay} periods a day` : 'Daily attendance only'}
              </li>
              <li>Late {s.lateCountsAsPresent ? 'counts' : 'does not count'} as attended</li>
              <li>Excused absences: {EXCUSED[s.excusedRule].toLowerCase()}</li>
              <li>Low attendance: below {s.lowThreshold}%</li>
              <li>Teachers may change attendance for {s.correctionWindowDays} days</li>
              <li>Approval {s.approvalRequired ? 'required' : 'not required'}</li>
              <li>Staff are late after {s.staffLateAfter}</li>
            </ul>
            <EntityDialog
              open={editing}
              title="Attendance rules"
              fields={FIELDS}
              initial={s}
              onClose={() => setEditing(false)}
              onSubmit={async (body) => {
                await api('/attendance/settings', {
                  method: 'PUT',
                  body: { version: s.version, ...body },
                });
                settings.reload();
                syncNow();
              }}
            />
          </Panel>
        )
      }
    </AsyncContent>
  );
}
