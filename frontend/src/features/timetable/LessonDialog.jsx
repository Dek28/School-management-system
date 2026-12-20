import { useEffect, useState } from 'react';
import { WEEKDAYS } from '@sms/shared';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { api } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';

/** Adds or changes one weekly lesson of a class. The server refuses double bookings. */
export function LessonDialog({ slot, classOptions, options, periods, onClose }) {
  const { syncNow } = useOffline();
  const [subjectId, setSubjectId] = useState('');
  useEffect(() => setSubjectId(slot?.lesson?.classSubjectId ?? ''), [slot]);
  if (!slot || !classOptions) return null;

  const subject = classOptions.subjects.find((s) => s.id === subjectId);
  const teachers = options.teachers.filter((t) => subject?.teacherIds.includes(t.id));
  const period = periods.find((p) => p.id === slot.periodId);
  const asOption = (x) => ({ value: x.id, label: x.name });

  const fields = [
    {
      name: 'classSubjectId',
      label: 'Subject',
      type: 'select',
      required: true,
      emptyLabel: 'Choose a subject',
      options: classOptions.subjects.map(asOption),
    },
    {
      name: 'teacherId',
      label: 'Teacher',
      type: 'select',
      nullable: true,
      emptyLabel: 'No teacher yet',
      hint: 'Only teachers assigned to the subject on the Academics page are listed.',
      options: teachers.map(asOption),
    },
    {
      name: 'classroomId',
      label: 'Classroom',
      type: 'select',
      nullable: true,
      options: options.classrooms.map(asOption),
    },
    ...(classOptions.sections.length
      ? [
          {
            name: 'sectionId',
            label: 'Section',
            type: 'select',
            nullable: true,
            emptyLabel: 'Whole class',
            options: classOptions.sections.map(asOption),
          },
        ]
      : []),
  ];

  return (
    <EntityDialog
      open
      title={slot.lesson ? 'Change lesson' : 'Add lesson'}
      description={`${classOptions.name} · ${WEEKDAYS[slot.day]}, ${period?.name}`}
      fields={fields}
      initial={slot.lesson}
      onValuesChange={(v) => setSubjectId(v.classSubjectId)}
      onClose={onClose}
      onSubmit={async (body) => {
        const full = {
          sectionId: null,
          ...body,
          // A teacher of the previously chosen subject must not carry over.
          teacherId: teachers.some((t) => t.id === body.teacherId) ? body.teacherId : null,
          classId: classOptions.id,
          day: slot.day,
          periodId: slot.periodId,
        };
        if (slot.lesson) {
          await api(`/timetable/lessons/${slot.lesson.id}`, {
            method: 'PATCH',
            body: { ...full, version: slot.lesson.version },
          });
        } else {
          await api('/timetable/lessons', { method: 'POST', body: full });
        }
        await syncNow();
      }}
    />
  );
}
