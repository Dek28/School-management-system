/** Counts only: the platform never reads a school's records through this. Run inside a tenant tx. */
export async function usageOf(tx, schoolId) {
  const [row] = await tx.$queryRaw`
    SELECT
      (SELECT count(*)::int FROM students WHERE school_id = ${schoolId}::uuid AND status = 'ACTIVE') AS students,
      (SELECT count(*)::int FROM school_memberships WHERE school_id = ${schoolId}::uuid AND status <> 'SUSPENDED') AS users,
      (SELECT COALESCE(sum(size_bytes), 0)::float8 FROM (
         SELECT size_bytes FROM student_files WHERE school_id = ${schoolId}::uuid
         UNION ALL SELECT size_bytes FROM staff_files WHERE school_id = ${schoolId}::uuid
         UNION ALL SELECT size_bytes FROM expense_files WHERE school_id = ${schoolId}::uuid) f) AS "storageBytes",
      (SELECT count(*)::int FROM audit_logs WHERE school_id = ${schoolId}::uuid AND occurred_at >= now() - interval '30 days') AS "actions30d",
      (SELECT max(occurred_at) FROM audit_logs WHERE school_id = ${schoolId}::uuid) AS "lastActivityAt"`;
  return row;
}

/** The steps a new school has to finish, computed from its records. */
export async function onboardingOf(tx, schoolId) {
  const school = await tx.school.findUnique({
    where: { id: schoolId },
    select: { status: true, settings: true, branding: true },
  });
  const where = { where: { schoolId } };
  // One after another: a transaction has a single database connection.
  const admins = await tx.schoolMembership.count({ where: { schoolId, status: 'ACTIVE' } });
  const years = await tx.academicYear.count(where);
  const grades = await tx.gradeLevel.count(where);
  const classes = await tx.schoolClass.count(where);
  const staff = await tx.staffMember.count(where);
  const students = await tx.student.count(where);
  const steps = [
    ['administrator', 'Administrator has accepted the invitation', admins > 0],
    ['configuration', 'Branding and settings are in place', !!school.settings && !!school.branding],
    ['activation', 'School is activated', school.status === 'ACTIVE'],
    ['year', 'School year created', years > 0],
    ['grades', 'Grade levels created', grades > 0],
    ['classes', 'Classes created', classes > 0],
    ['staff', 'Staff added', staff > 0],
    ['students', 'Students added', students > 0],
  ].map(([key, label, done]) => ({ key, label, done }));
  return { steps, done: steps.filter((s) => s.done).length, total: steps.length };
}
