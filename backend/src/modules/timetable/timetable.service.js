import { DEFAULT_WORKING_DAYS, ERROR_CODES, WEEKDAYS } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { canSeeStudent } from '../access/studentScope.js';
import { mapDbError } from '../academics/academics.service.js';
import { record, ruleViolation } from '../students/core.js';
import { fullName } from '../students/present.js';
import { schoolNow } from '../attendance/core.js';
import {
  ENTRY_INCLUDE,
  SUBSTITUTION_INCLUDE,
  presentEntry,
  presentPeriod,
  presentSubstitution,
} from './present.js';
import { entryWhere, substitutionWhere } from './visibility.js';
import { timetablePdf } from './pdf.js';

const notFound = (what) => new ApiError(404, ERROR_CODES.NOT_FOUND, `${what} not found`);
const versionConflict = () =>
  new ApiError(
    409,
    ERROR_CODES.VERSION_CONFLICT,
    'This record was changed by someone else. Reload and try again.',
  );
/** A double booking: 409 with one line per clash. */
const clash = (problems) =>
  new ApiError(
    409,
    ERROR_CODES.CONFLICT,
    problems.map((p) => p.message).join(' '),
    problems.map((p) => ({ path: p.field, message: p.message })),
  );

const toDate = (s) => new Date(`${s}T00:00:00Z`);
const weekday = (s) => toDate(s).getUTCDay();
const lock = (tx, key) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;

export async function loadWorkingDays(tx, schoolId) {
  const row = await tx.timetableSettings.findUnique({ where: { schoolId } });
  return { workingDays: row?.workingDays ?? [...DEFAULT_WORKING_DAYS], version: row?.version ?? 0 };
}

const periodsOf = (tx, schoolId) =>
  tx.timetablePeriod.findMany({ where: { schoolId }, orderBy: { startTime: 'asc' } });

const activeYear = async (tx, schoolId, id) => {
  const year = await tx.academicYear.findFirst({
    where: { schoolId, ...(id ? { id } : { status: 'ACTIVE' }) },
  });
  if (!year)
    throw id ? notFound('Academic year') : ruleViolation('There is no active academic year');
  return year;
};

export function createTimetableService() {
  const run = (req, fn) =>
    req.tenant(fn).catch((err) => {
      throw mapDbError(err, 'That slot was just taken by someone else. Reload and try again.');
    });
  const ctxOf = (req) => ({ schoolId: req.auth.schoolId, audit: req.audit });

  // ── Working days and periods ─────────────────────────────────────────────────────────────
  const getSettings = (req) => run(req, (tx) => loadWorkingDays(tx, req.auth.schoolId));

  const saveSettings = (req, { version, workingDays }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const current = await tx.timetableSettings.findUnique({ where: { schoolId } });
      if ((current?.version ?? 0) !== version) throw versionConflict();
      const used = await tx.timetableEntry.findMany({
        where: { schoolId, class: { academicYear: { status: { not: 'CLOSED' } } } },
        select: { day: true },
        distinct: ['day'],
      });
      const orphaned = used.filter((u) => !workingDays.includes(u.day));
      if (orphaned.length) {
        throw ruleViolation(
          `Lessons are still scheduled on ${orphaned.map((o) => WEEKDAYS[o.day]).join(', ')}. Move or remove them first.`,
        );
      }
      const data = { workingDays, updatedById: userId };
      const row = current
        ? await tx.timetableSettings.update({ where: { schoolId }, data })
        : await tx.timetableSettings.create({ data: { ...data, schoolId } });
      await record(tx, ctxOf(req), 'timetable.settings.updated', 'timetable_settings', row, {
        before: current && { workingDays: current.workingDays },
        after: { workingDays },
      });
      return { workingDays: row.workingDays, version: row.version };
    });

  const listPeriods = (req) =>
    run(req, async (tx) => (await periodsOf(tx, req.auth.schoolId)).map(presentPeriod));

  const assertNoOverlap = async (tx, schoolId, data, ownId) => {
    await lock(tx, `periods:${schoolId}`);
    const other = (await periodsOf(tx, schoolId)).find(
      (p) => p.id !== ownId && data.startTime < p.endTime && data.endTime > p.startTime,
    );
    if (other) {
      throw clash([
        {
          field: 'startTime',
          message: `Overlaps “${other.name}” (${other.startTime}–${other.endTime}).`,
        },
      ]);
    }
  };

  const createPeriod = (req, data) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      await assertNoOverlap(tx, schoolId, data);
      const row = await tx.timetablePeriod.create({
        data: { ...data, schoolId, updatedById: userId },
      });
      await record(tx, ctxOf(req), 'timetable.period.created', 'timetable_periods', row, {
        after: data,
      });
      return presentPeriod(row);
    });

  const findPeriod = async (tx, schoolId, id) => {
    const row = await tx.timetablePeriod.findFirst({ where: { schoolId, id } });
    if (!row) throw notFound('Period');
    return row;
  };

  const updatePeriod = (req, id, { version, ...data }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const current = await findPeriod(tx, schoolId, id);
      if (current.version !== version) throw versionConflict();
      await assertNoOverlap(tx, schoolId, data, id);
      if (
        data.kind === 'BREAK' &&
        (await tx.timetableEntry.count({ where: { schoolId, periodId: id } }))
      ) {
        throw ruleViolation('This period has lessons, so it cannot become a break');
      }
      const row = await tx.timetablePeriod.update({
        where: { schoolId_id: { schoolId, id } },
        data: { ...data, updatedById: userId },
      });
      await record(tx, ctxOf(req), 'timetable.period.updated', 'timetable_periods', row, {
        before: presentPeriod(current),
        after: presentPeriod(row),
      });
      return presentPeriod(row);
    });

  const removePeriod = (req, id) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const current = await findPeriod(tx, schoolId, id);
      if (await tx.timetableEntry.count({ where: { schoolId, periodId: id } })) {
        throw ruleViolation('Remove the lessons in this period first');
      }
      await tx.timetablePeriod.delete({ where: { schoolId_id: { schoolId, id } } });
      await record(tx, ctxOf(req), 'timetable.period.removed', 'timetable_periods', current, {
        before: presentPeriod(current),
      });
      return { removed: true };
    });

  // ── Reading timetables ───────────────────────────────────────────────────────────────────
  /** Lessons of a year, optionally for one class, teacher, room or student. */
  const lessons = async (
    tx,
    auth,
    { academicYearId, classId, teacherId, classroomId, studentId },
  ) => {
    const { schoolId } = auth;
    const year = await activeYear(tx, schoolId, academicYearId);
    const filters = [await entryWhere(tx, auth)];
    if (studentId) {
      if (!(await canSeeStudent(tx, auth, studentId))) throw notFound('Student');
      const placement = await tx.enrollment.findFirst({
        where: { schoolId, studentId, academicYearId: year.id, endDate: null },
      });
      filters.push(
        placement
          ? {
              classId: placement.classId,
              OR: [{ sectionId: null }, { sectionId: placement.sectionId }],
            }
          : { id: { in: [] } },
      );
    }
    const rows = await tx.timetableEntry.findMany({
      where: {
        schoolId,
        academicYearId: year.id,
        ...(classId && { classId }),
        ...(teacherId && { teacherId }),
        ...(classroomId && { classroomId }),
        AND: filters,
      },
      include: ENTRY_INCLUDE,
      orderBy: [{ day: 'asc' }, { period: { startTime: 'asc' } }],
    });
    return { year, entries: rows.map(presentEntry) };
  };

  const timetable = (req, query) =>
    run(req, async (tx) => {
      const { year, entries } = await lessons(tx, req.auth, query);
      return {
        academicYearId: year.id,
        workingDays: (await loadWorkingDays(tx, req.auth.schoolId)).workingDays,
        periods: (await periodsOf(tx, req.auth.schoolId)).map(presentPeriod),
        entries,
      };
    });

  const exportPdf = (req, { view, id }) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const key = {
        class: 'classId',
        teacher: 'teacherId',
        room: 'classroomId',
        student: 'studentId',
      }[view];
      const { year, entries } = await lessons(tx, req.auth, { [key]: id });
      let subject;
      if (view === 'student') {
        const s = await tx.student.findFirst({ where: { schoolId, id } });
        subject = fullName(s);
      } else {
        const first = entries[0];
        // Nothing to name (or nothing the caller may see): there is no timetable to export.
        if (!first) throw notFound('Timetable');
        subject = { class: first.className, teacher: first.teacherName, room: first.classroomName }[
          view
        ];
      }
      const school = await tx.school.findUniqueOrThrow({ where: { id: schoolId } });
      return timetablePdf({
        title: `Timetable – ${subject}`,
        subtitle: `${school.name} · ${year.name}`,
        view,
        workingDays: (await loadWorkingDays(tx, schoolId)).workingDays,
        periods: await periodsOf(tx, schoolId),
        entries,
      });
    });

  /** What the scheduling forms offer: classes with their sections and subjects, rooms, teachers. */
  const options = (req) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const year = await activeYear(tx, schoolId);
      const [classes, rooms, teachers] = await Promise.all([
        tx.schoolClass.findMany({
          where: { schoolId, academicYearId: year.id, archivedAt: null },
          include: {
            gradeLevel: true,
            sections: { where: { archivedAt: null }, orderBy: { name: 'asc' } },
            subjects: { include: { subject: true, teachers: true } },
          },
          orderBy: [{ gradeLevel: { sequence: 'asc' } }, { name: 'asc' }],
        }),
        tx.classroom.findMany({ where: { schoolId, archivedAt: null }, orderBy: { name: 'asc' } }),
        tx.schoolMembership.findMany({
          where: {
            schoolId,
            status: 'ACTIVE',
            OR: [
              { teacherAssignments: { some: {} } },
              { classesTaught: { some: {} } },
              { userRoles: { some: { role: { key: 'TEACHER' } } } },
            ],
          },
          include: { user: { select: { fullName: true } } },
          orderBy: { user: { fullName: 'asc' } },
        }),
      ]);
      return {
        academicYearId: year.id,
        classes: classes.map((c) => ({
          id: c.id,
          name: `${c.gradeLevel.name} – ${c.name}`,
          sections: c.sections.map((s) => ({ id: s.id, name: s.name })),
          subjects: c.subjects
            .map((cs) => ({
              id: cs.id,
              name: cs.subject.name,
              teacherIds: cs.teachers.map((t) => t.membershipId),
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        })),
        classrooms: rooms.map((r) => ({ id: r.id, name: r.name })),
        teachers: teachers.map((t) => ({ id: t.id, name: t.user.fullName })),
      };
    });

  // ── Scheduling lessons ───────────────────────────────────────────────────────────────────
  /** Refuses invalid lessons, then double bookings. Returns the class's academic year id. */
  const checkLesson = async (tx, schoolId, data, ownId) => {
    const klass = await tx.schoolClass.findFirst({ where: { schoolId, id: data.classId } });
    if (!klass) throw notFound('Class');
    if (klass.archivedAt) throw ruleViolation('This class is archived');
    // One writer per slot at a time, so the checks below cannot be overtaken.
    await lock(tx, `slot:${schoolId}:${data.day}:${data.periodId}`);

    const { workingDays } = await loadWorkingDays(tx, schoolId);
    if (!workingDays.includes(data.day)) {
      throw ruleViolation(`${WEEKDAYS[data.day]} is not a working day`);
    }
    const period = await findPeriod(tx, schoolId, data.periodId);
    if (period.kind !== 'LESSON')
      throw ruleViolation(`“${period.name}” is a break, not a lesson period`);
    const subject = await tx.classSubject.findFirst({
      where: { schoolId, id: data.classSubjectId, classId: data.classId },
      include: { teachers: true },
    });
    if (!subject) throw ruleViolation('That subject is not taught in this class');
    if (data.teacherId && !subject.teachers.some((t) => t.membershipId === data.teacherId)) {
      throw ruleViolation('That teacher is not assigned to this subject in this class');
    }
    if (data.sectionId) {
      const section = await tx.classSection.findFirst({
        where: { schoolId, id: data.sectionId, classId: data.classId, archivedAt: null },
      });
      if (!section) throw ruleViolation('That section does not belong to this class');
    }
    if (data.classroomId) {
      const room = await tx.classroom.findFirst({
        where: { schoolId, id: data.classroomId, archivedAt: null },
      });
      if (!room) throw ruleViolation('That classroom is not available');
    }

    const sameSlot = await tx.timetableEntry.findMany({
      where: {
        schoolId,
        academicYearId: klass.academicYearId,
        day: data.day,
        periodId: data.periodId,
        ...(ownId && { id: { not: ownId } }),
      },
      include: ENTRY_INCLUDE,
    });
    const problems = [];
    for (const other of sameSlot.map(presentEntry)) {
      const lesson = `${other.subjectName} with ${other.className}`;
      if (data.teacherId && other.teacherId === data.teacherId) {
        problems.push({
          field: 'teacherId',
          message: `${other.teacherName} already teaches ${lesson} then.`,
        });
      }
      if (data.classroomId && other.classroomId === data.classroomId) {
        problems.push({
          field: 'classroomId',
          message: `${other.classroomName} is already used for ${lesson} then.`,
        });
      }
      if (
        other.classId === data.classId &&
        (!other.sectionId || !data.sectionId || other.sectionId === data.sectionId)
      ) {
        problems.push({
          field: 'periodId',
          message: `The class already has ${other.subjectName} then.`,
        });
      }
    }
    if (problems.length) throw clash(problems);
    return klass.academicYearId;
  };

  const findLesson = async (tx, schoolId, id) => {
    const row = await tx.timetableEntry.findFirst({
      where: { schoolId, id },
      include: ENTRY_INCLUDE,
    });
    if (!row) throw notFound('Lesson');
    return row;
  };

  const createLesson = (req, data) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const academicYearId = await checkLesson(tx, schoolId, data);
      const row = await tx.timetableEntry.create({
        data: { ...data, academicYearId, schoolId, updatedById: userId },
        include: ENTRY_INCLUDE,
      });
      await record(tx, ctxOf(req), 'timetable.lesson.created', 'timetable_entries', row, {
        after: presentEntry(row),
      });
      return presentEntry(row);
    });

  const updateLesson = (req, id, { version, ...data }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const current = await findLesson(tx, schoolId, id);
      if (current.version !== version) throw versionConflict();
      if (current.classId !== data.classId)
        throw ruleViolation('A lesson cannot move to another class');
      await checkLesson(tx, schoolId, data, id);
      // Substitutions arranged for the old time no longer make sense.
      if (current.day !== data.day || current.periodId !== data.periodId) {
        const { date } = await schoolNow(tx, schoolId);
        await tx.timetableSubstitution.deleteMany({
          where: { schoolId, entryId: id, date: { gte: toDate(date) } },
        });
      }
      const row = await tx.timetableEntry.update({
        where: { schoolId_id: { schoolId, id } },
        data: { ...data, updatedById: userId },
        include: ENTRY_INCLUDE,
      });
      await record(tx, ctxOf(req), 'timetable.lesson.updated', 'timetable_entries', row, {
        before: presentEntry(current),
        after: presentEntry(row),
      });
      return presentEntry(row);
    });

  const removeLesson = (req, id) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const current = await findLesson(tx, schoolId, id);
      await tx.timetableEntry.delete({ where: { schoolId_id: { schoolId, id } } });
      await record(tx, ctxOf(req), 'timetable.lesson.removed', 'timetable_entries', current, {
        before: presentEntry(current),
      });
      return { removed: true };
    });

  // ── Substitutions ────────────────────────────────────────────────────────────────────────
  const listSubstitutions = (req, { from, to }) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const rows = await tx.timetableSubstitution.findMany({
        where: {
          schoolId,
          date: { gte: toDate(from), lte: toDate(to) },
          AND: [await substitutionWhere(tx, req.auth)],
        },
        include: SUBSTITUTION_INCLUDE,
        orderBy: [{ date: 'asc' }, { entry: { period: { startTime: 'asc' } } }],
      });
      return rows.map(presentSubstitution);
    });

  const createSubstitution = (req, data) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const entry = await findLesson(tx, schoolId, data.entryId);
      const year = await activeYear(tx, schoolId, entry.academicYearId);
      const date = toDate(data.date);
      if (date < year.startDate || date > year.endDate) {
        throw ruleViolation('That date is outside the academic year');
      }
      if (weekday(data.date) !== entry.day) {
        throw ruleViolation(`This lesson is on ${WEEKDAYS[entry.day]}s; choose such a date`);
      }
      const holiday = await tx.calendarEvent.findFirst({
        where: { schoolId, type: 'HOLIDAY', startDate: { lte: date }, endDate: { gte: date } },
      });
      if (holiday) throw ruleViolation(`That day is a holiday (${holiday.title})`);
      if (data.substituteId === entry.teacherId) {
        throw ruleViolation('The substitute must be someone other than the usual teacher');
      }
      const substitute = await tx.schoolMembership.findFirst({
        where: { schoolId, id: data.substituteId, status: 'ACTIVE' },
        include: { user: { select: { fullName: true } } },
      });
      if (!substitute) throw ruleViolation('The substitute must be an active member of the school');
      await lock(tx, `slot:${schoolId}:${entry.day}:${entry.periodId}`);

      // What else happens in this period on that date.
      const [usual, covers] = await Promise.all([
        tx.timetableEntry.findMany({
          where: {
            schoolId,
            academicYearId: entry.academicYearId,
            day: entry.day,
            periodId: entry.periodId,
            id: { not: entry.id },
          },
          include: ENTRY_INCLUDE,
        }),
        tx.timetableSubstitution.findMany({
          where: { schoolId, date, entry: { periodId: entry.periodId } },
        }),
      ]);
      const covered = new Set(covers.map((c) => c.entryId));
      const name = substitute.user.fullName;
      const problems = [];
      // Busy with their own lesson (unless someone is covering it) or covering another one.
      const own = usual.find((u) => u.teacherId === data.substituteId && !covered.has(u.id));
      if (
        own ||
        covers.some((c) => c.substituteId === data.substituteId && c.entryId !== entry.id)
      ) {
        problems.push({ field: 'substituteId', message: `${name} is already teaching then.` });
      }
      if (data.classroomId) {
        const taken =
          usual.some((u) => u.classroomId === data.classroomId) ||
          covers.some((c) => c.classroomId === data.classroomId && c.entryId !== entry.id);
        if (taken) {
          problems.push({ field: 'classroomId', message: 'That classroom is in use then.' });
        }
      }
      if (problems.length) throw clash(problems);

      if (covered.has(entry.id)) {
        throw clash([{ field: 'date', message: 'This lesson already has a substitute that day.' }]);
      }
      const row = await tx.timetableSubstitution.create({
        data: { ...data, date, schoolId, updatedById: userId },
        include: SUBSTITUTION_INCLUDE,
      });
      await record(
        tx,
        ctxOf(req),
        'timetable.substitution.created',
        'timetable_substitutions',
        row,
        {
          after: presentSubstitution(row),
        },
      );
      return presentSubstitution(row);
    });

  const removeSubstitution = (req, id) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const current = await tx.timetableSubstitution.findFirst({
        where: { schoolId, id },
        include: SUBSTITUTION_INCLUDE,
      });
      if (!current) throw notFound('Substitution');
      await tx.timetableSubstitution.delete({ where: { schoolId_id: { schoolId, id } } });
      await record(
        tx,
        ctxOf(req),
        'timetable.substitution.removed',
        'timetable_substitutions',
        current,
        { before: presentSubstitution(current) },
      );
      return { removed: true };
    });

  return {
    getSettings,
    saveSettings,
    listPeriods,
    createPeriod,
    updatePeriod,
    removePeriod,
    timetable,
    exportPdf,
    options,
    createLesson,
    updateLesson,
    removeLesson,
    listSubstitutions,
    createSubstitution,
    removeSubstitution,
  };
}
