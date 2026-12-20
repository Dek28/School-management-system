/**
 * Who sees what, shared by the API and the offline download.
 *
 *  - Staff (anyone with "View academics") see every timetable and every event.
 *  - Others (parents) see the lessons of the classes their VERIFIED children are in now, and the
 *    events meant for everyone.
 */
import { studentScope } from '../access/studentScope.js';

export const isStaff = (auth) => auth.permissions.has('academics.read');

/** Prisma `where` fragment for TimetableEntry. */
export async function entryWhere(tx, auth) {
  if (isStaff(auth)) return {};
  const scope = await studentScope(tx, auth);
  const placements = await tx.enrollment.findMany({
    where: { schoolId: auth.schoolId, endDate: null, studentId: { in: scope.studentIds ?? [] } },
    select: { classId: true, sectionId: true },
  });
  return {
    OR: placements.flatMap((p) => [
      { classId: p.classId, sectionId: null },
      ...(p.sectionId ? [{ classId: p.classId, sectionId: p.sectionId }] : []),
    ]),
  };
}

export async function substitutionWhere(tx, auth) {
  return isStaff(auth) ? {} : { entry: await entryWhere(tx, auth) };
}

export const eventWhere = (auth) => (isStaff(auth) ? {} : { audience: 'EVERYONE' });
