import { useState } from 'react';
import { WEEKDAYS, orderDays } from '@sms/shared';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Checkbox } from '../../components/ui/Field.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { AsyncContent, EmptyState } from '../../components/ui/States.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';

const PERIOD_FIELDS = [
  { name: 'name', label: 'Name', required: true, maxLength: 50 },
  {
    name: 'kind',
    label: 'Type',
    type: 'select',
    required: true,
    default: 'LESSON',
    options: [
      { value: 'LESSON', label: 'Lesson' },
      { value: 'BREAK', label: 'Break' },
    ],
  },
  { name: 'startTime', label: 'Starts', type: 'time', required: true },
  { name: 'endTime', label: 'Ends', type: 'time', required: true },
];

function WorkingDays({ settings, weekStartsOn, onSaved }) {
  const [days, setDays] = useState(settings.workingDays);
  const [message, setMessage] = useState({ kind: 'success', text: '' });
  async function save() {
    try {
      await api('/timetable/settings', {
        method: 'PUT',
        body: { version: settings.version, workingDays: days },
      });
      setMessage({ kind: 'success', text: 'Working days saved.' });
      onSaved();
    } catch (err) {
      setMessage({ kind: 'error', text: err.message });
    }
  }
  return (
    <Panel
      title="Working days"
      actions={
        <Button size="sm" onClick={save}>
          Save days
        </Button>
      }
    >
      {message.text && <Alert kind={message.kind}>{message.text}</Alert>}
      <div className="flex flex-wrap gap-4">
        {orderDays([0, 1, 2, 3, 4, 5, 6], weekStartsOn).map((d) => (
          <Checkbox
            key={d}
            label={WEEKDAYS[d]}
            checked={days.includes(d)}
            onChange={(e) => setDays(e.target.checked ? [...days, d] : days.filter((x) => x !== d))}
          />
        ))}
      </div>
    </Panel>
  );
}

export function SetupTab({ data }) {
  const { syncNow } = useOffline();
  const settings = useApi('/timetable/settings');
  const [editing, setEditing] = useState(null); // {} for a new period
  const [error, setError] = useState('');

  async function remove(id) {
    setError('');
    try {
      await api(`/timetable/periods/${id}`, { method: 'DELETE' });
      await syncNow();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-4">
      <AsyncContent state={settings}>
        {(s) =>
          s && (
            <WorkingDays
              key={s.version}
              settings={s}
              weekStartsOn={data.weekStartsOn}
              onSaved={() => {
                settings.reload();
                syncNow();
              }}
            />
          )
        }
      </AsyncContent>
      <Panel
        title="Periods of the school day"
        actions={
          <Button size="sm" onClick={() => setEditing({})}>
            Add period
          </Button>
        }
      >
        {error && <Alert>{error}</Alert>}
        {!data.periods.length ? (
          <EmptyState title="No periods yet" />
        ) : (
          <ul className="divide-y divide-line text-sm">
            {data.periods.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{p.name}</span> · {p.startTime}–{p.endTime}
                  {p.kind === 'BREAK' && ' · break'}
                </span>
                <span className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setEditing(p)}>
                    Edit
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => remove(p.id)}>
                    Remove
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {editing && (
        <EntityDialog
          open
          title={editing.id ? 'Change period' : 'Add period'}
          fields={PERIOD_FIELDS}
          initial={editing}
          onClose={() => setEditing(null)}
          onSubmit={async (body) => {
            await api(editing.id ? `/timetable/periods/${editing.id}` : '/timetable/periods', {
              method: editing.id ? 'PATCH' : 'POST',
              body: editing.id ? { ...body, version: editing.version } : body,
            });
            await syncNow();
          }}
        />
      )}
    </div>
  );
}
