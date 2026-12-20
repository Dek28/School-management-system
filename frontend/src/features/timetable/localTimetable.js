import { DEFAULT_WORKING_DAYS, orderDays } from '@sms/shared';
import { fullNameOf } from '../students/common.js';

/**
 * The timetable and calendar from what this device holds, so they read the same with or without
 * a connection. Only what the server allowed this user to download is here.
 */
export async function readTimetable(db) {
  const [config, lessons, events, students, enrollments] = await Promise.all([
    db.schoolConfig.toArray(),
    db.timetableEntries.toArray(),
    db.events.toArray(),
    db.students.toArray(),
    db.enrollments.toArray(),
  ]);
  const of = (type) => config.filter((c) => c.entityType === type);
  const weekStartsOn = of('school.settings')[0]?.weekStartsOn ?? 6;
  const closed = new Set(
    of('academic.year')
      .filter((y) => y.status === 'CLOSED')
      .map((y) => y.id),
  );
  const placement = new Map(enrollments.filter((e) => !e.endDate).map((e) => [e.studentId, e]));
  return {
    weekStartsOn,
    workingDays: orderDays(
      of('timetable.settings')[0]?.workingDays ?? DEFAULT_WORKING_DAYS,
      weekStartsOn,
    ),
    periods: of('timetable.period').sort((a, b) => a.startTime.localeCompare(b.startTime)),
    lessons: lessons.filter((l) => !closed.has(l.academicYearId)),
    substitutions: of('timetable.substitution').sort((a, b) => a.date.localeCompare(b.date)),
    events: events.sort(
      (a, b) =>
        a.startDate.localeCompare(b.startDate) ||
        (a.startTime ?? '').localeCompare(b.startTime ?? ''),
    ),
    students: students
      .filter((s) => !s.archivedAt && placement.has(s.id))
      .map((s) => ({
        id: s.id,
        name: fullNameOf(s),
        classId: placement.get(s.id).classId,
        sectionId: placement.get(s.id).sectionId ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export const VIEWS = {
  class: { label: 'Class', id: 'classId', name: 'className' },
  teacher: { label: 'Teacher', id: 'teacherId', name: 'teacherName' },
  room: { label: 'Classroom', id: 'classroomId', name: 'classroomName' },
  student: { label: 'Student' },
};

/** What can be chosen in a view: the classes, teachers, rooms or students that appear. */
export function choices(data, view) {
  if (view === 'student') return data.students.map(({ id, name }) => ({ id, name }));
  const { id, name } = VIEWS[view];
  const found = new Map(data.lessons.filter((l) => l[id]).map((l) => [l[id], l[name]]));
  return [...found]
    .map(([key, label]) => ({ id: key, name: label }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function lessonsFor(data, view, id) {
  if (view === 'student') {
    const s = data.students.find((x) => x.id === id);
    if (!s) return [];
    return data.lessons.filter(
      (l) => l.classId === s.classId && (!l.sectionId || l.sectionId === s.sectionId),
    );
  }
  return data.lessons.filter((l) => l[VIEWS[view].id] === id);
}

/** Why no lessons are expected on a date, or null on an ordinary school day. */
export function dayOff(data, date) {
  const holiday = data.events.find(
    (e) => e.type === 'HOLIDAY' && e.startDate <= date && e.endDate >= date,
  );
  if (holiday) return `a holiday (${holiday.title})`;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return data.workingDays.includes(weekday) ? null : 'not a working day';
}
