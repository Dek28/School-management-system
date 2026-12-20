import { useState } from 'react';
import { Printer } from 'lucide-react';
import { CALENDAR_EVENT_TYPES } from '@sms/shared';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Input } from '../../components/ui/Field.jsx';
import { FilterBar, PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { EmptyState, LoadingBlock } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';
import { fmtDay } from '../academics/common.js';
import { period, today } from '../attendance/common.js';
import { useTimetable } from './useTimetable.js';

export const EVENT_LABEL = {
  ACADEMIC: 'Academic event',
  HOLIDAY: 'Holiday',
  EXAM: 'Examination',
  PARENT_MEETING: 'Parent meeting',
  SCHOOL_MEETING: 'School meeting',
  SPECIAL: 'Special event',
};
const TONE = { HOLIDAY: 'success', EXAM: 'warning' };

const FIELDS = [
  {
    name: 'type',
    label: 'Type',
    type: 'select',
    required: true,
    default: 'ACADEMIC',
    options: CALENDAR_EVENT_TYPES.map((value) => ({ value, label: EVENT_LABEL[value] })),
  },
  { name: 'title', label: 'Title', required: true, maxLength: 150 },
  { name: 'startDate', label: 'From', type: 'date', required: true },
  { name: 'endDate', label: 'To', type: 'date', required: true },
  { name: 'startTime', label: 'Start time', type: 'time', nullable: true },
  { name: 'endTime', label: 'End time', type: 'time', nullable: true },
  { name: 'location', label: 'Place', nullable: true, maxLength: 150 },
  { name: 'description', label: 'Details', nullable: true, maxLength: 1000 },
  {
    name: 'audience',
    label: 'Who sees it',
    type: 'select',
    required: true,
    default: 'EVERYONE',
    options: [
      { value: 'EVERYONE', label: 'Everyone, including parents' },
      { value: 'STAFF', label: 'Staff only' },
    ],
  },
];

export function CalendarPage() {
  const { me } = useAuth();
  const { syncNow } = useOffline();
  const data = useTimetable();
  const canEdit = me.permissions.includes('calendar.manage') && !me.offlineSession;
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [editing, setEditing] = useState(null); // {} for a new event
  const [error, setError] = useState('');
  const { from, to } = period('month', `${month || today().slice(0, 7)}-01`);
  const events = data?.events.filter((e) => e.startDate <= to && e.endDate >= from);

  async function remove(e) {
    if (!window.confirm(`Delete “${e.title}” from the calendar?`)) return;
    setError('');
    try {
      await api(`/calendar/events/${e.id}`, { method: 'DELETE' });
      await syncNow();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <>
      <PageHeader
        title="School calendar"
        description="Holidays, examinations, meetings and events. Available offline once synchronised."
        actions={canEdit && <Button onClick={() => setEditing({})}>Add event</Button>}
      />
      <FilterBar>
        <Input
          type="month"
          aria-label="Month"
          className="!w-48"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        />
        <Button variant="secondary" size="sm" onClick={() => window.print()}>
          <Printer className="size-4" aria-hidden="true" /> Print
        </Button>
      </FilterBar>
      {error && <Alert>{error}</Alert>}
      {!events ? (
        <LoadingBlock />
      ) : !events.length ? (
        <EmptyState title="Nothing on the calendar this month" />
      ) : (
        <Panel>
          <ul className="divide-y divide-line text-sm">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                <div>
                  <p className="font-medium text-ink">
                    {e.title}{' '}
                    <StatusBadge tone={TONE[e.type] ?? 'neutral'} label={EVENT_LABEL[e.type]} />
                  </p>
                  <p className="text-muted">
                    {fmtDay(e.startDate)}
                    {e.endDate !== e.startDate && ` – ${fmtDay(e.endDate)}`}
                    {e.startTime && ` · ${e.startTime}${e.endTime ? `–${e.endTime}` : ''}`}
                    {e.location && ` · ${e.location}`}
                    {e.audience === 'STAFF' && ' · staff only'}
                  </p>
                  {e.description && <p className="mt-1">{e.description}</p>}
                </div>
                {canEdit && (
                  <span className="flex gap-2 print:hidden">
                    <Button size="sm" variant="secondary" onClick={() => setEditing(e)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => remove(e)}>
                      Delete
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {editing && (
        <EntityDialog
          open
          title={editing.id ? 'Change event' : 'Add event'}
          fields={FIELDS}
          initial={editing}
          onClose={() => setEditing(null)}
          onSubmit={async (body) => {
            await api(editing.id ? `/calendar/events/${editing.id}` : '/calendar/events', {
              method: editing.id ? 'PATCH' : 'POST',
              body: editing.id ? { ...body, version: editing.version } : body,
            });
            await syncNow();
          }}
        />
      )}
    </>
  );
}
