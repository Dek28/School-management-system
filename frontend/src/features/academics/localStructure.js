// Offline reading of the academic structure. The sync engine keeps every academic record in the
// device's `schoolConfig` store; this rebuilds the same shape the API's /academics/structure
// returns, so screens do not care where the data came from.

const T = {
  years: 'academic.year',
  terms: 'academic.term',
  educationLevels: 'academic.level',
  gradeLevels: 'academic.grade',
  classrooms: 'academic.classroom',
  subjects: 'academic.subject',
  classes: 'academic.class',
  sections: 'academic.section',
  gradeSubjects: 'academic.grade_subject',
  classSubjects: 'academic.class_subject',
  teacherAssignments: 'academic.teacher',
};

// Local bookkeeping fields never reach the screens.
const clean = ({ entityType: _t, schoolId: _s, createdAtLocal: _c, ...rest }) =>
  Object.fromEntries(Object.entries(rest).filter(([k]) => !k.startsWith('_')));

const live = (r) => !r.archivedAt;
const byText = (key) => (a, b) => String(a[key]).localeCompare(String(b[key]));

/** Returns the structure for `yearId` (default: the active year, else the latest) or null if empty. */
export async function readLocalStructure(db, yearId, members = []) {
  const rows = await db.schoolConfig.where('entityType').startsWith('academic.').toArray();
  if (!rows.length) return null;
  const by = (type) => rows.filter((r) => r.entityType === type).map(clean);

  const years = by(T.years).sort((a, b) => b.startDate.localeCompare(a.startDate));
  const selected =
    years.find((y) => y.id === yearId) ?? years.find((y) => y.status === 'ACTIVE') ?? years[0];
  const id = selected?.id ?? null;

  const bySeq = (a, b) => a.sequence - b.sequence || a.name.localeCompare(b.name);
  const classes = by(T.classes)
    .filter((c) => live(c) && c.academicYearId === id)
    .sort(byText('name'));
  const classIds = new Set(classes.map((c) => c.id));
  const classSubjects = by(T.classSubjects).filter((c) => classIds.has(c.classId));
  const subjectIds = new Set(classSubjects.map((c) => c.id));

  return {
    academicYearId: id,
    years,
    educationLevels: by(T.educationLevels).filter(live).sort(bySeq),
    gradeLevels: by(T.gradeLevels).filter(live).sort(bySeq),
    gradeSubjects: by(T.gradeSubjects),
    classrooms: by(T.classrooms).filter(live).sort(byText('code')),
    subjects: by(T.subjects).filter(live).sort(byText('code')),
    terms: by(T.terms)
      .filter((t) => live(t) && t.academicYearId === id)
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.sequence - b.sequence),
    classes,
    sections: by(T.sections)
      .filter((s) => live(s) && classIds.has(s.classId))
      .sort(byText('name')),
    classSubjects,
    teacherAssignments: by(T.teacherAssignments).filter((t) => subjectIds.has(t.classSubjectId)),
    members,
  };
}
