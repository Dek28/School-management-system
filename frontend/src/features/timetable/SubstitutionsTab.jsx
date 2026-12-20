import { useState } from 'react';
import { WEEKDAYS } from '@sms/shared';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { EmptyState } from '../../components/ui/States.jsx';
import { api } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';
import { today } from '../attendance/common.js';
import { fmtDay } from '../academics/common.js';

const weekday = (date) => (date ? new Date(`${date}T00:00:00Z`).getUTCDay() : null);

export function SubstitutionsTab({ data, options, canEdit }) {
  const { syncNow } = useOffline();
  const [adding, setAdding] = useState(false);
  const [date, setDate] = useState('');
  const [error, setError] = useState('');
  const upcoming = data.substitutions.filter((s) => s.date >= today());
  const periodName = (id) => data.periods.find((p) => p.id === id)?.name ?? '';

  const lessons = data.lessons
    .filter((l) => l.day === weekday(date))
    .map((l) => ({
      value: l.id,
      label: `${periodName(l.periodId)} · ${l.className} · ${l.subjectName}${l.teacherName ? ` (${l.teacherName})` : ''}`,
    }));

  async function remove(id) {
    setError('');
    try {
      await api(`/timetable/substitutions/${id}`, { method: 'DELETE' });
      await syncNow();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Panel
      title="Substitutions from today"
      actions={
        canEdit && (
          <Button
            size="sm"
            onClick={() => {
              setDate('');
              setAdding(true);
            }}
          >
            Arrange a substitute
          </Button>
        )
      }
    >
      {error && <Alert>{error}</Alert>}
      {!upcoming.length ? (
        <EmptyState title="No substitutions arranged" />
      ) : (
        <ul className="divide-y divide-line text-sm">
          {upcoming.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <p className="font-medium">
                  {WEEKDAYS[weekday(s.date)]} {fmtDay(s.date)} · {periodName(s.periodId)} ·{' '}
                  {s.className} · {s.subjectName}
                </p>
                <p className="text-muted">
                  {s.substituteName} instead of {s.teacherName ?? 'no assigned teacher'}
                  {s.classroomName && ` · in ${s.classroomName}`}
                  {s.note && ` · ${s.note}`}
                </p>
              </div>
              {canEdit && (
                <Button size="sm" variant="secondary" onClick={() => remove(s.id)}>
                  Cancel substitution
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && options && (
        <EntityDialog
          open
          title="Arrange a substitute"
          fields={[
            { name: 'date', label: 'Date', type: 'date', required: true },
            {
              name: 'entryId',
              label: 'Lesson',
              type: 'select',
              required: true,
              emptyLabel: date ? 'Choose a lesson' : 'Choose a date first',
              options: lessons,
            },
            {
              name: 'substituteId',
              label: 'Substitute teacher',
              type: 'select',
              required: true,
              emptyLabel: 'Choose a teacher',
              options: options.teachers.map((t) => ({ value: t.id, label: t.name })),
            },
            { name: 'note', label: 'Note', nullable: true, maxLength: 300 },
          ]}
          onValuesChange={(v) => setDate(v.date)}
          onClose={() => setAdding(false)}
          onSubmit={async (body) => {
            await api('/timetable/substitutions', { method: 'POST', body });
            await syncNow();
          }}
        />
      )}
    </Panel>
  );
}
