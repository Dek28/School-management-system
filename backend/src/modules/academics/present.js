// How academic records leave the server: API responses and the sync feed share these shapes.
const iso = (d) => d?.toISOString?.() ?? d ?? null;
export const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ?? null));
const meta = (r) => ({
  version: r.version,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

export const presentYear = (r) => ({
  id: r.id,
  name: r.name,
  startDate: day(r.startDate),
  endDate: day(r.endDate),
  status: r.status,
  closedAt: iso(r.closedAt),
  ...meta(r),
});

export const presentTerm = (r) => ({
  id: r.id,
  academicYearId: r.academicYearId,
  name: r.name,
  kind: r.kind,
  startDate: day(r.startDate),
  endDate: day(r.endDate),
  sequence: r.sequence,
  archivedAt: iso(r.archivedAt),
  ...meta(r),
});

export const presentEducationLevel = (r) => ({
  id: r.id,
  name: r.name,
  sequence: r.sequence,
  archivedAt: iso(r.archivedAt),
  ...meta(r),
});

export const presentGradeLevel = (r) => ({
  id: r.id,
  educationLevelId: r.educationLevelId,
  code: r.code,
  name: r.name,
  sequence: r.sequence,
  archivedAt: iso(r.archivedAt),
  ...meta(r),
});

export const presentClassroom = (r) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  capacity: r.capacity,
  archivedAt: iso(r.archivedAt),
  ...meta(r),
});

export const presentSubject = (r) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  archivedAt: iso(r.archivedAt),
  ...meta(r),
});

export const presentClass = (r) => ({
  id: r.id,
  academicYearId: r.academicYearId,
  gradeLevelId: r.gradeLevelId,
  name: r.name,
  capacity: r.capacity,
  status: r.status,
  classTeacherId: r.classTeacherId,
  classroomId: r.classroomId,
  archivedAt: iso(r.archivedAt),
  ...meta(r),
});

export const presentSection = (r) => ({
  id: r.id,
  classId: r.classId,
  name: r.name,
  capacity: r.capacity,
  classroomId: r.classroomId,
  archivedAt: iso(r.archivedAt),
  ...meta(r),
});

export const presentGradeSubject = (r) => ({
  id: r.id,
  gradeLevelId: r.gradeLevelId,
  subjectId: r.subjectId,
  isCompulsory: r.isCompulsory,
  ...meta(r),
});

export const presentClassSubject = (r) => ({
  id: r.id,
  classId: r.classId,
  subjectId: r.subjectId,
  isCompulsory: r.isCompulsory,
  ...meta(r),
});

export const presentTeacherAssignment = (r) => ({
  id: r.id,
  classSubjectId: r.classSubjectId,
  membershipId: r.membershipId,
  ...meta(r),
});
