import { useState } from 'react';
import { FileDown, Printer } from 'lucide-react';
import { WEEKDAYS } from '@sms/shared';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { FilterBar, Panel } from '../../components/ui/Panel.jsx';
import { EmptyState } from '../../components/ui/States.jsx';
import { api, apiDownload } from '../../services/apiClient.js';
import { VIEWS, choices, lessonsFor } from './localTimetable.js';
import { LessonDialog } from './LessonDialog.jsx';

/** One lesson inside a cell: the subject, then whatever the view does not already say. */
function Lesson({ lesson, view, onEdit, onRemove }) {
  const who = view === 'teacher' || view === 'room' ? lesson.className : lesson.teacherName;
  const where = view === 'room' ? lesson.teacherName : lesson.classroomName;
  return (
    <div className="mb-1 rounded-md bg-primary/5 p-1.5 last:mb-0 print:bg-transparent print:p-0">
      <p className="font-medium text-ink">
        {lesson.subjectName}
        {lesson.sectionName && ` (${lesson.sectionName})`}
      </p>
      {who && <p className="text-xs text-muted">{who}</p>}
      {where && <p className="text-xs text-muted">{where}</p>}
      {onEdit && (
        <p className="mt-1 flex gap-2 text-xs print:hidden">
          <button type="button" className="text-primary" onClick={onEdit}>
            Edit
          </button>
          <button type="button" className="text-danger" onClick={onRemove}>
            Remove
          </button>
        </p>
      )}
    </div>
  );
}

export function WeekTab({ data, options, canEdit }) {
  const { syncNow } = useOffline();
  const [view, setView] = useState(null);
  const [chosen, setChosen] = useState('');
  const [editing, setEditing] = useState(null); // { day, periodId, lesson? }
  const [error, setError] = useState('');

  // Start with the first view that has something to show (a parent has students and classes).
  const current =
    view ??
    (canEdit ? 'class' : (['class', 'student'].find((v) => choices(data, v).length) ?? 'class'));
  // A scheduler can pick any class or teacher, including ones with an empty timetable.
  const list =
    canEdit && options && current !== 'student'
      ? { class: options.classes, teacher: options.teachers, room: options.classrooms }[current]
      : choices(data, current);
  const selected = list.some((c) => c.id === chosen) ? chosen : (list[0]?.id ?? '');
  const lessons = lessonsFor(data, current, selected);
  const editable = canEdit && options && current === 'class' && selected;

  async function act(fn) {
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err.message);
    }
  }
  const remove = (lesson) =>
    act(async () => {
      await api(`/timetable/lessons/${lesson.id}`, { method: 'DELETE' });
      await syncNow();
    });
  const pdf = () =>
    act(() => apiDownload(`/timetable/export.pdf?view=${current}&id=${selected}`, 'timetable.pdf'));

  const title = list.find((c) => c.id === selected)?.name ?? '';

  return (
    <>
      <FilterBar>
        <Select
          aria-label="View by"
          className="!w-40"
          value={current}
          onChange={(e) => {
            setView(e.target.value);
            setChosen('');
          }}
        >
          {Object.entries(VIEWS).map(([key, v]) => (
            <option key={key} value={key}>
              {v.label}
            </option>
          ))}
        </Select>
        <Select
          aria-label={VIEWS[current].label}
          className="!w-56"
          value={selected}
          onChange={(e) => setChosen(e.target.value)}
        >
          {list.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Button variant="secondary" size="sm" onClick={() => window.print()}>
          <Printer className="size-4" aria-hidden="true" /> Print
        </Button>
        {navigator.onLine && lessons.length > 0 && (
          <Button variant="secondary" size="sm" onClick={pdf}>
            <FileDown className="size-4" aria-hidden="true" /> PDF
          </Button>
        )}
      </FilterBar>
      {error && <Alert>{error}</Alert>}
      {!data.periods.length ? (
        <EmptyState title="No timetable yet">
          {canEdit
            ? 'Add the lesson periods under Setup first.'
            : 'Nothing has been published, or this device has not synchronised yet.'}
        </EmptyState>
      ) : !selected ? (
        <EmptyState title="Nothing to show in this view" />
      ) : (
        <Panel title={title} bodyClassName="overflow-x-auto">
          <table className="w-full min-w-[40rem] table-fixed border-collapse text-sm">
            <thead>
              <tr>
                <th scope="col" className="w-28 border-b border-line p-2 text-start">
                  Period
                </th>
                {data.workingDays.map((d) => (
                  <th key={d} scope="col" className="border-b border-line p-2 text-start">
                    {WEEKDAYS[d]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.periods.map((p) => (
                <tr key={p.id} className="align-top">
                  <th scope="row" className="border-b border-line p-2 text-start font-medium">
                    {p.name}
                    <span className="block text-xs font-normal text-muted">
                      {p.startTime}–{p.endTime}
                    </span>
                  </th>
                  {p.kind === 'BREAK' ? (
                    <td
                      colSpan={data.workingDays.length}
                      className="border-b border-line bg-slate-50 p-2 text-center text-xs text-muted"
                    >
                      Break
                    </td>
                  ) : (
                    data.workingDays.map((d) => {
                      const here = lessons.filter((l) => l.day === d && l.periodId === p.id);
                      return (
                        <td key={d} className="border-s border-b border-line p-1">
                          {here.map((l) => (
                            <Lesson
                              key={l.id}
                              lesson={l}
                              view={current}
                              onEdit={
                                editable &&
                                (() => setEditing({ day: d, periodId: p.id, lesson: l }))
                              }
                              onRemove={() => remove(l)}
                            />
                          ))}
                          {editable && !here.some((l) => !l.sectionId) && (
                            <button
                              type="button"
                              aria-label={`Add lesson on ${WEEKDAYS[d]}, ${p.name}`}
                              className="w-full rounded border border-dashed border-line py-1 text-xs text-muted print:hidden"
                              onClick={() => setEditing({ day: d, periodId: p.id })}
                            >
                              + Add
                            </button>
                          )}
                        </td>
                      );
                    })
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
      {editable && (
        <LessonDialog
          slot={editing}
          classOptions={options.classes.find((c) => c.id === selected)}
          options={options}
          periods={data.periods}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
