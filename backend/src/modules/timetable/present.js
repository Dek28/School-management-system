// Timetable rows as the API returns them and devices store them. Names travel with each row, so
// a parent's or teacher's device can show a timetable without downloading the whole structure.

const stamp = (r) => ({
  version: r.version,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});
const dayString = (d) => d.toISOString().slice(0, 10);
const teacherName = (m) => m?.user.fullName ?? null;
const withUser = { include: { user: { select: { fullName: true } } } };

export const ENTRY_INCLUDE = {
  class: { include: { gradeLevel: true } },
  section: true,
  classSubject: { include: { subject: true } },
  teacher: withUser,
  classroom: true,
};
export const presentEntry = (r) => ({
  id: r.id,
  academicYearId: r.academicYearId,
  classId: r.classId,
  className: `${r.class.gradeLevel.name} – ${r.class.name}`,
  sectionId: r.sectionId,
  sectionName: r.section?.name ?? null,
  day: r.day,
  periodId: r.periodId,
  classSubjectId: r.classSubjectId,
  subjectName: r.classSubject.subject.name,
  teacherId: r.teacherId,
  teacherName: teacherName(r.teacher),
  classroomId: r.classroomId,
  classroomName: r.classroom?.name ?? null,
  ...stamp(r),
});

export const SUBSTITUTION_INCLUDE = {
  substitute: withUser,
  classroom: true,
  entry: { include: ENTRY_INCLUDE },
};
export const presentSubstitution = (r) => {
  const e = presentEntry(r.entry);
  return {
    id: r.id,
    entryId: r.entryId,
    date: dayString(r.date),
    substituteId: r.substituteId,
    substituteName: teacherName(r.substitute),
    classroomId: r.classroomId,
    classroomName: r.classroom?.name ?? null,
    note: r.note,
    classId: e.classId,
    sectionId: e.sectionId,
    periodId: e.periodId,
    className: e.className,
    subjectName: e.subjectName,
    teacherId: e.teacherId,
    teacherName: e.teacherName,
    ...stamp(r),
  };
};

export const presentPeriod = (r) => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  startTime: r.startTime,
  endTime: r.endTime,
  ...stamp(r),
});

export const presentTimetableSettings = (r) => ({
  id: r.id,
  workingDays: r.workingDays,
  ...stamp(r),
});

export const presentEvent = (r) => ({
  id: r.id,
  type: r.type,
  title: r.title,
  description: r.description,
  location: r.location,
  startDate: dayString(r.startDate),
  endDate: dayString(r.endDate),
  startTime: r.startTime,
  endTime: r.endTime,
  audience: r.audience,
  ...stamp(r),
});
