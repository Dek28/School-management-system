/**
 * Which students a user may see (resource-level access).
 *
 *  - `students.read.all`  → every student of the school.
 *  - otherwise ("View students" alone) → students enrolled in the classes the user teaches
 *    (class teacher, or assigned to teach a subject there) plus the children of a guardian record
 *    linked to the user's login whose relationship the school has VERIFIED, and the user's own
 *    student record when the login is a student's.
 *
 * One definition, used by the students API, guardians API and the offline sync, so what a device
 * downloads is exactly what the same person could read online.
 */
/**
 * The students a PORTAL user is: the user's own student record (a student's login) and the children
 * of a guardian record linked to the login whose relationship the school has VERIFIED.
 * Returns `{ self, children }` (arrays of student ids).
 */
export async function portalStudents(tx, auth) {
  const { schoolId, membershipId } = auth;
  if (!membershipId) return { self: [], children: [] };
  const [own, links] = await Promise.all([
    tx.student.findMany({
      where: { schoolId, membershipId, archivedAt: null },
      select: { id: true },
    }),
    tx.studentGuardian.findMany({
      where: {
        schoolId,
        verifiedAt: { not: null },
        guardian: { membershipId, archivedAt: null },
        student: { archivedAt: null },
      },
      select: { studentId: true },
    }),
  ]);
  return {
    self: own.map((s) => s.id),
    children: [...new Set(links.map((l) => l.studentId))],
  };
}

export async function studentScope(tx, auth) {
  if (auth.permissions.has('students.read.all')) return { all: true };
  const { schoolId, membershipId } = auth;
  if (!membershipId) return { all: false, classIds: [], studentIds: [] };
  const [taught, assigned, portal] = await Promise.all([
    tx.schoolClass.findMany({
      where: { schoolId, classTeacherId: membershipId, archivedAt: null },
      select: { id: true },
    }),
    tx.teacherAssignment.findMany({
      where: { schoolId, membershipId },
      select: { classSubject: { select: { classId: true } } },
    }),
    portalStudents(tx, auth),
  ]);
  return {
    all: false,
    classIds: [
      ...new Set([...taught.map((c) => c.id), ...assigned.map((a) => a.classSubject.classId)]),
    ],
    studentIds: [...new Set([...portal.self, ...portal.children])],
  };
}

/** Prisma `where` fragment for the Student model. */
export const studentWhere = (scope) =>
  scope.all
    ? {}
    : {
        OR: [
          { enrollments: { some: { endDate: null, classId: { in: scope.classIds } } } },
          { id: { in: scope.studentIds } },
        ],
      };

/** Prisma `where` fragment for the Enrollment model (the whole history of a visible student). */
export const enrollmentWhere = (scope) => (scope.all ? {} : { student: studentWhere(scope) });

/** True when the student is within the scope. */
export async function canSeeStudent(tx, auth, studentId) {
  const scope = await studentScope(tx, auth);
  if (scope.all) return true;
  const hit = await tx.student.findFirst({
    where: { schoolId: auth.schoolId, id: studentId, ...studentWhere(scope) },
    select: { id: true },
  });
  return Boolean(hit);
}
