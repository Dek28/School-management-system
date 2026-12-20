import { fullNameOf } from './common.js';

const UNSENT = ['SAVED_LOCALLY', 'PENDING', 'SYNCING', 'FAILED', 'CONFLICTED', 'REJECTED'];

/**
 * The student list rebuilt from what this device holds: the downloaded roster, placements and
 * academic structure, plus registrations made here that the server has not accepted yet.
 * Supports the same filters as the API for the fields a device has (no date of birth, no contacts).
 */
export async function readLocalStudents(db, f = {}) {
  const [students, enrollments, config] = await Promise.all([
    db.students.toArray(),
    db.enrollments.toArray(),
    db.schoolConfig.toArray(),
  ]);
  const by = (type) => new Map(config.filter((c) => c.entityType === type).map((c) => [c.id, c]));
  const classes = by('academic.class');
  const grades = by('academic.grade');
  const years = by('academic.year');
  const sections = by('academic.section');
  const open = new Map(enrollments.filter((e) => !e.endDate).map((e) => [e.studentId, e]));

  const placementOf = (id) => {
    const e = open.get(id);
    const klass = e && classes.get(e.classId);
    if (!klass) return null;
    const grade = grades.get(klass.gradeLevelId);
    return {
      enrollmentId: e.id,
      academicYearId: e.academicYearId,
      academicYear: years.get(e.academicYearId)?.name ?? '',
      classId: e.classId,
      className: `${grade?.name ?? ''} – ${klass.name}`,
      gradeCode: grade?.code ?? '',
      sectionId: e.sectionId ?? null,
      sectionName: e.sectionId ? (sections.get(e.sectionId)?.name ?? null) : null,
      since: e.startDate,
    };
  };

  let rows = students.map((s) => ({
    ...s,
    fullName: fullNameOf(s),
    admissionNo: s.admissionNo ?? null,
    status: s.status ?? 'ACTIVE',
    archivedAt: s.archivedAt ?? null,
    placement: placementOf(s.id),
    duplicateOf: null,
    unsent: UNSENT.includes(s._syncState),
  }));

  const tokens = (f.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  rows = rows.filter((s) => {
    if (f.archived === 'only' ? !s.archivedAt : f.archived !== 'include' && s.archivedAt)
      return false;
    if (f.status && s.status !== f.status) return false;
    if (f.gender && s.gender !== f.gender) return false;
    if (f.classId && s.placement?.classId !== f.classId) return false;
    if (f.academicYearId && s.placement?.academicYearId !== f.academicYearId) return false;
    if (f.unplaced && (s.placement || s.status !== 'ACTIVE')) return false;
    if (f.duplicates && !s.duplicateOfId) return false;
    const hay = `${s.fullName} ${s.admissionNo ?? ''}`.toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });

  const dir = f.order === 'desc' ? -1 : 1;
  const key =
    f.sort === 'admissionNo'
      ? (s) => s.admissionNo ?? '~'
      : f.sort === 'createdAt'
        ? (s) => s.createdAt ?? ''
        : (s) => `${s.lastName} ${s.firstName}`.toLowerCase();
  rows.sort((a, b) => dir * String(key(a)).localeCompare(String(key(b))));

  const page = f.page ?? 1;
  const pageSize = f.pageSize ?? 25;
  return {
    items: rows.slice((page - 1) * pageSize, page * pageSize),
    meta: { page, pageSize, total: rows.length },
    hasData: students.length > 0,
  };
}
