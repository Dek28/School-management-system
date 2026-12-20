import { ERROR_CODES, attendanceRate } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { portalStudents } from '../access/studentScope.js';
import { dayString, loadSettings, schoolNow, toDate } from '../attendance/core.js';
import { presentEvent } from '../timetable/present.js';

const notFound = () => new ApiError(404, ERROR_CODES.NOT_FOUND, 'Student not found');
const fullName = (s) => [s.firstName, s.otherNames, s.lastName].filter(Boolean).join(' ');

const PLACEMENT = {
  enrollments: {
    where: { endDate: null },
    include: { class: { include: { gradeLevel: true } }, section: true, academicYear: true },
    take: 1,
  },
};

/**
 * The portal: what a student sees of themself and a parent sees of their verified children.
 * Every read starts from `portalStudents`, so a student id from the address bar or an API call
 * that is not the person's own record or a verified child is "not found", never "forbidden".
 *
 * Only information meant for the family is returned: no contacts of other people, no teacher
 * remarks on attendance, no draft or unpublished results (results themselves are read through the
 * examinations reports, which apply the same rule).
 */
export function createPortalService() {
  const run = (req, fn) => req.tenant(fn);

  async function allowed(tx, req, studentId) {
    const { self, children } = await portalStudents(tx, req.auth);
    if (![...self, ...children].includes(studentId)) throw notFound();
    return self.includes(studentId) ? 'SELF' : 'CHILD';
  }

  const presentPerson = (s, kind, link) => {
    const e = s.enrollments[0];
    return {
      studentId: s.id,
      kind,
      relationship: kind === 'CHILD' ? (link?.relationship ?? null) : null,
      admissionNo: s.admissionNo,
      fullName: fullName(s),
      gender: s.gender,
      status: s.status,
      className: e ? `${e.class.gradeLevel.name} – ${e.class.name}` : null,
      sectionName: e?.section?.name ?? null,
      academicYear: e?.academicYear.name ?? null,
    };
  };

  const people = (req) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const { self, children } = await portalStudents(tx, req.auth);
      const ids = [...new Set([...self, ...children])];
      if (!ids.length) return [];
      const [students, links] = await Promise.all([
        tx.student.findMany({
          where: { schoolId, id: { in: ids } },
          include: PLACEMENT,
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        }),
        tx.studentGuardian.findMany({
          where: {
            schoolId,
            studentId: { in: ids },
            verifiedAt: { not: null },
            guardian: { membershipId: req.auth.membershipId },
          },
        }),
      ]);
      return students.map((s) =>
        presentPerson(
          s,
          self.includes(s.id) ? 'SELF' : 'CHILD',
          links.find((l) => l.studentId === s.id),
        ),
      );
    });

  const profile = (req, studentId) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const kind = await allowed(tx, req, studentId);
      const s = await tx.student.findFirst({
        where: { schoolId, id: studentId },
        include: PLACEMENT,
      });
      if (!s) throw notFound();
      const links = await tx.studentGuardian.findMany({
        where: { schoolId, studentId, verifiedAt: { not: null }, guardian: { archivedAt: null } },
        include: { guardian: { select: { fullName: true } } },
        orderBy: { createdAt: 'asc' },
      });
      return {
        ...presentPerson(s, kind),
        dateOfBirth: dayString(s.dateOfBirth),
        admissionDate: dayString(s.admissionDate),
        // Names and relationship only: a family's phone numbers and addresses stay with the school.
        guardians: links.map((l) => ({
          fullName: l.guardian.fullName,
          relationship: l.relationship,
        })),
      };
    });

  const attendance = (req, studentId, { from, to }) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      await allowed(tx, req, studentId);
      const settings = await loadSettings(tx, schoolId);
      const rows = await tx.studentAttendance.findMany({
        where: { schoolId, studentId, date: { gte: toDate(from), lte: toDate(to) } },
        orderBy: [{ date: 'desc' }, { session: 'asc' }],
      });
      const counts = {};
      for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
      return {
        from,
        to,
        counts,
        rate: attendanceRate(counts, settings),
        // Teacher remarks are internal and are not part of the family's view.
        records: rows.map((r) => ({
          id: r.id,
          date: dayString(r.date),
          session: r.session,
          status: r.status,
        })),
      };
    });

  /** One screen of the essentials: profile, the last 30 days of attendance, and coming events. */
  const overview = (req, studentId) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      await allowed(tx, req, studentId);
      const { date: today } = await schoolNow(tx, schoolId);
      const from = dayString(new Date(toDate(today).getTime() - 29 * 86_400_000));
      const [settings, rows, events] = await Promise.all([
        loadSettings(tx, schoolId),
        tx.studentAttendance.findMany({
          where: { schoolId, studentId, date: { gte: toDate(from), lte: toDate(today) } },
          select: { status: true },
        }),
        tx.calendarEvent.findMany({
          where: { schoolId, audience: 'EVERYONE', endDate: { gte: toDate(today) } },
          orderBy: [{ startDate: 'asc' }, { startTime: 'asc' }],
          take: 5,
        }),
      ]);
      const counts = {};
      for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
      return {
        today,
        attendance: { from, to: today, counts, rate: attendanceRate(counts, settings) },
        events: events.map(presentEvent),
      };
    });

  return { people, profile, attendance, overview };
}
