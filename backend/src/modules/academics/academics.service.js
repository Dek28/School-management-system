import { ERROR_CODES } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { auditSchool } from '../audit/audit.service.js';
import {
  presentClass,
  presentClassroom,
  presentClassSubject,
  presentEducationLevel,
  presentGradeLevel,
  presentGradeSubject,
  presentSection,
  presentSubject,
  presentTeacherAssignment,
  presentTerm,
  presentYear,
} from './present.js';

const toDate = (s) => new Date(`${s}T00:00:00Z`);

const ruleViolation = (message) => new ApiError(422, ERROR_CODES.RULE_VIOLATION, message);
const conflict = (message) => new ApiError(409, ERROR_CODES.CONFLICT, message);
const versionConflict = () =>
  new ApiError(
    409,
    ERROR_CODES.VERSION_CONFLICT,
    'This record was changed by someone else. Reload it and try again.',
  );
const yearClosed = () =>
  new ApiError(
    409,
    ERROR_CODES.ACADEMIC_YEAR_CLOSED,
    'This academic year is closed. Its records can no longer change.',
  );

/**
 * Turns what the database says into what the user can act on. The triggers in the migration are
 * the last line of defence for every academic rule; their messages are written for people.
 */
export function mapDbError(err, duplicateMessage) {
  if (err instanceof ApiError) return err;
  if (err?.code === 'P2002') {
    return conflict(duplicateMessage ?? 'A record with these values already exists');
  }
  const text = String(err?.message ?? '');
  if (/check_violation|violates check constraint|23514/.test(text)) {
    const own = /code: "23514", message: "([^"]*)"/.exec(text)?.[1]?.trim();
    const isConstraint = /violates check constraint/.test(text);
    if (/closed/.test(own ?? '') && /academic year/.test(own ?? '')) return yearClosed();
    return ruleViolation(
      own && !isConstraint
        ? `${own[0].toUpperCase()}${own.slice(1)}`
        : 'These values break an academic rule',
    );
  }
  return err;
}

/** Runs `fn`, translating database rule violations into API errors. */
async function guard(fn, duplicateMessage) {
  try {
    return await fn();
  } catch (err) {
    throw mapDbError(err, duplicateMessage);
  }
}

/** Versioned update: the row must still be at `version` (and not archived, when it can be). */
async function updateVersioned(tx, model, { schoolId, id, version, data, archivable = true }) {
  const { count } = await tx[model].updateMany({
    where: { schoolId, id, version, ...(archivable && { archivedAt: null }) },
    data,
  });
  if (count === 1) return;
  const exists = await tx[model].findFirst({ where: { schoolId, id }, select: { id: true } });
  throw exists ? versionConflict() : ApiError.notFound();
}

async function loadYear(tx, schoolId, id) {
  const year = await tx.academicYear.findFirst({ where: { schoolId, id } });
  if (!year) throw ApiError.notFound('Academic year not found');
  return year;
}

/** A closed year refuses every change to what belongs to it (also enforced by triggers). */
async function assertYearOpen(tx, schoolId, yearId) {
  const year = await loadYear(tx, schoolId, yearId);
  if (year.status === 'CLOSED') throw yearClosed();
  return year;
}

const present = {
  year: presentYear,
  term: presentTerm,
  educationLevel: presentEducationLevel,
  gradeLevel: presentGradeLevel,
  classroom: presentClassroom,
  subject: presentSubject,
  schoolClass: presentClass,
  section: presentSection,
};

/**
 * Academic structure of the ACTIVE school: years, periods, grade levels, classes, sections,
 * subjects, curriculum and teacher assignments. Every write runs in one tenant transaction with
 * its audit entry; the database triggers back every rule up.
 */
export function createAcademicsService() {
  // ── Shared checks ────────────────────────────────────────────────────────────────────────
  const findLive = async (tx, model, schoolId, id, label) => {
    const row = await tx[model].findFirst({ where: { schoolId, id, archivedAt: null } });
    if (!row) throw ruleViolation(`${label} does not exist or is archived`);
    return row;
  };

  async function assertActiveMember(tx, schoolId, membershipId, label) {
    const m = await tx.schoolMembership.findFirst({
      where: { schoolId, id: membershipId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!m) throw ruleViolation(`${label} is not an active member of this school`);
  }

  // ── Generic archive-able resources ───────────────────────────────────────────────────────
  /**
   * cfg: { model, entity, label, view, duplicate, order, filter(query),
   *        create(tx, req, input) → data, update(tx, req, before, input) → data,
   *        beforeArchive(tx, req, row), afterArchive(tx, req, row) }
   */
  function crud(cfg) {
    const audit = (tx, req, action, row, before) =>
      auditSchool(tx, req.auth.schoolId, {
        action: `${cfg.entity}.${action}`,
        entityType: cfg.entity,
        entityId: row.id,
        before: before ? cfg.view(before) : undefined,
        after: cfg.view(row),
        ...req.audit,
      });
    const load = async (tx, schoolId, id) => {
      const row = await tx[cfg.model].findFirst({ where: { schoolId, id } });
      if (!row) throw ApiError.notFound(`${cfg.label} not found`);
      return row;
    };

    return {
      list: (req, query = {}) =>
        req.tenant(async (tx) => {
          const rows = await tx[cfg.model].findMany({
            where: {
              schoolId: req.auth.schoolId,
              ...(query.includeArchived === 'true' ? {} : { archivedAt: null }),
              ...(cfg.filter?.(query) ?? {}),
            },
            orderBy: cfg.order,
          });
          return rows.map(cfg.view);
        }),

      get: (req, id) => req.tenant(async (tx) => cfg.view(await load(tx, req.auth.schoolId, id))),

      create: (req, input) =>
        guard(
          () =>
            req.tenant(async (tx) => {
              const { schoolId, userId } = req.auth;
              const data = await cfg.create(tx, req, input);
              const row = await tx[cfg.model].create({
                data: { schoolId, updatedById: userId, ...data },
              });
              await audit(tx, req, 'created', row);
              return cfg.view(row);
            }),
          cfg.duplicate,
        ),

      update: (req, id, { version, ...input }) =>
        guard(
          () =>
            req.tenant(async (tx) => {
              const { schoolId, userId } = req.auth;
              const before = await load(tx, schoolId, id);
              if (before.archivedAt) throw conflict(`This ${cfg.label.toLowerCase()} is archived`);
              const data = await cfg.update(tx, req, before, input);
              await updateVersioned(tx, cfg.model, {
                schoolId,
                id,
                version,
                data: { ...data, updatedById: userId },
              });
              const after = await load(tx, schoolId, id);
              await audit(tx, req, 'updated', after, before);
              return cfg.view(after);
            }),
          cfg.duplicate,
        ),

      archive: (req, id, { version }) =>
        guard(() =>
          req.tenant(async (tx) => {
            const { schoolId, userId } = req.auth;
            const before = await load(tx, schoolId, id);
            if (before.archivedAt)
              throw conflict(`This ${cfg.label.toLowerCase()} is already archived`);
            await cfg.beforeArchive?.(tx, req, before);
            await updateVersioned(tx, cfg.model, {
              schoolId,
              id,
              version,
              data: { archivedAt: new Date(), updatedById: userId },
            });
            await cfg.afterArchive?.(tx, req, before);
            const after = await load(tx, schoolId, id);
            await audit(tx, req, 'archived', after, before);
            return cfg.view(after);
          }),
        ),
    };
  }

  const dates = (input) => ({
    ...(input.startDate && { startDate: toDate(input.startDate) }),
    ...(input.endDate && { endDate: toDate(input.endDate) }),
  });
  const inUse = (what) => conflict(`Cannot archive: ${what}. Remove or archive those first.`);

  const terms = crud({
    model: 'term',
    entity: 'academic_term',
    label: 'Period',
    view: presentTerm,
    duplicate: 'A period of this kind with this name already exists in the academic year',
    order: [{ startDate: 'asc' }, { sequence: 'asc' }],
    filter: (q) => (q.academicYearId ? { academicYearId: q.academicYearId } : {}),
    async create(tx, req, input) {
      await assertYearOpen(tx, req.auth.schoolId, input.academicYearId);
      const rest = { ...input };
      delete rest.startDate;
      delete rest.endDate;
      return { ...rest, ...dates(input) };
    },
    async update(tx, req, before, input) {
      await assertYearOpen(tx, req.auth.schoolId, before.academicYearId);
      return { ...input, ...dates(input) };
    },
    beforeArchive: (tx, req, row) => assertYearOpen(tx, req.auth.schoolId, row.academicYearId),
  });

  const educationLevels = crud({
    model: 'educationLevel',
    entity: 'education_level',
    label: 'Education level',
    view: presentEducationLevel,
    duplicate: 'An education level with this name already exists',
    order: [{ sequence: 'asc' }, { name: 'asc' }],
    create: async (_tx, _req, input) => input,
    update: async (_tx, _req, _before, input) => input,
    async beforeArchive(tx, req, row) {
      const n = await tx.gradeLevel.count({
        where: { schoolId: req.auth.schoolId, educationLevelId: row.id, archivedAt: null },
      });
      if (n) throw inUse(`${n} grade level(s) belong to it`);
    },
  });

  const gradeLevels = crud({
    model: 'gradeLevel',
    entity: 'grade_level',
    label: 'Grade level',
    view: presentGradeLevel,
    duplicate: 'A grade level with this code already exists',
    order: [{ sequence: 'asc' }, { name: 'asc' }],
    async create(tx, req, input) {
      await findLive(
        tx,
        'educationLevel',
        req.auth.schoolId,
        input.educationLevelId,
        'The education level',
      );
      return input;
    },
    update: async (_tx, _req, _before, input) => input,
    async beforeArchive(tx, req, row) {
      const n = await tx.schoolClass.count({
        where: {
          schoolId: req.auth.schoolId,
          gradeLevelId: row.id,
          archivedAt: null,
          academicYear: { status: { not: 'CLOSED' } },
        },
      });
      if (n) throw inUse(`${n} class(es) of this grade level are in a planned or active year`);
    },
  });

  const classrooms = crud({
    model: 'classroom',
    entity: 'classroom',
    label: 'Classroom',
    view: presentClassroom,
    duplicate: 'A classroom with this code already exists',
    order: [{ code: 'asc' }],
    create: async (_tx, _req, input) => input,
    update: async (_tx, _req, _before, input) => input,
    async beforeArchive(tx, req, row) {
      const open = { archivedAt: null, academicYear: { status: { not: 'CLOSED' } } };
      const n =
        (await tx.schoolClass.count({
          where: { schoolId: req.auth.schoolId, classroomId: row.id, ...open },
        })) +
        (await tx.classSection.count({
          where: {
            schoolId: req.auth.schoolId,
            classroomId: row.id,
            archivedAt: null,
            class: { academicYear: { status: { not: 'CLOSED' } } },
          },
        }));
      if (n) throw inUse(`${n} class(es) or section(s) use this room`);
    },
  });

  const subjects = crud({
    model: 'subject',
    entity: 'subject',
    label: 'Subject',
    view: presentSubject,
    duplicate: 'A subject with this code already exists',
    order: [{ code: 'asc' }],
    create: async (_tx, _req, input) => input,
    update: async (_tx, _req, _before, input) => input,
    async beforeArchive(tx, req, row) {
      const { schoolId } = req.auth;
      const inCurriculum = await tx.gradeLevelSubject.count({
        where: { schoolId, subjectId: row.id },
      });
      if (inCurriculum)
        throw inUse(`it is part of the curriculum of ${inCurriculum} grade level(s)`);
      const inClasses = await tx.classSubject.count({
        where: {
          schoolId,
          subjectId: row.id,
          class: { archivedAt: null, academicYear: { status: { not: 'CLOSED' } } },
        },
      });
      if (inClasses) throw inUse(`${inClasses} class(es) in a planned or active year teach it`);
    },
  });

  /** Classroom and class teacher given on a class or section must belong to this school. */
  async function checkPlacement(tx, schoolId, { classroomId, classTeacherId }) {
    if (classroomId) await findLive(tx, 'classroom', schoolId, classroomId, 'The classroom');
    if (classTeacherId) await assertActiveMember(tx, schoolId, classTeacherId, 'The class teacher');
  }

  const classes = crud({
    model: 'schoolClass',
    entity: 'class',
    label: 'Class',
    view: presentClass,
    duplicate: 'This grade level already has a class with this name in the academic year',
    order: [{ name: 'asc' }],
    filter: (q) => (q.academicYearId ? { academicYearId: q.academicYearId } : {}),
    async create(tx, req, input) {
      const { schoolId } = req.auth;
      await assertYearOpen(tx, schoolId, input.academicYearId);
      await findLive(tx, 'gradeLevel', schoolId, input.gradeLevelId, 'The grade level');
      await checkPlacement(tx, schoolId, input);
      return input;
    },
    async update(tx, req, before, input) {
      const { schoolId } = req.auth;
      await assertYearOpen(tx, schoolId, before.academicYearId);
      await checkPlacement(tx, schoolId, input);
      return input;
    },
    beforeArchive: (tx, req, row) => assertYearOpen(tx, req.auth.schoolId, row.academicYearId),
    // A class that is archived takes its sections with it, so none is left without a class.
    afterArchive: (tx, req, row) =>
      tx.classSection.updateMany({
        where: { schoolId: req.auth.schoolId, classId: row.id, archivedAt: null },
        data: { archivedAt: new Date(), updatedById: req.auth.userId },
      }),
  });

  const sections = crud({
    model: 'classSection',
    entity: 'class_section',
    label: 'Section',
    view: presentSection,
    duplicate: 'This class already has a section with this name',
    order: [{ name: 'asc' }],
    filter: (q) => (q.classId ? { classId: q.classId } : {}),
    async create(tx, req, input) {
      const { schoolId } = req.auth;
      const cls = await findLive(tx, 'schoolClass', schoolId, input.classId, 'The class');
      await assertYearOpen(tx, schoolId, cls.academicYearId);
      await checkPlacement(tx, schoolId, input);
      return input;
    },
    async update(tx, req, before, input) {
      const { schoolId } = req.auth;
      const cls = await tx.schoolClass.findFirst({ where: { schoolId, id: before.classId } });
      await assertYearOpen(tx, schoolId, cls.academicYearId);
      await checkPlacement(tx, schoolId, input);
      return input;
    },
    async beforeArchive(tx, req, row) {
      const cls = await tx.schoolClass.findFirst({
        where: { schoolId: req.auth.schoolId, id: row.classId },
      });
      await assertYearOpen(tx, req.auth.schoolId, cls.academicYearId);
    },
  });

  // ── Academic years ───────────────────────────────────────────────────────────────────────
  const yearAudit = (tx, req, action, row, before, metadata) =>
    auditSchool(tx, req.auth.schoolId, {
      action: `academic_year.${action}`,
      entityType: 'academic_year',
      entityId: row.id,
      before: before ? presentYear(before) : undefined,
      after: presentYear(row),
      metadata,
      ...req.audit,
    });

  const years = {
    list: (req) =>
      req.tenant(async (tx) =>
        (
          await tx.academicYear.findMany({
            where: { schoolId: req.auth.schoolId },
            orderBy: { startDate: 'desc' },
          })
        ).map(presentYear),
      ),

    get: (req, id) =>
      req.tenant(async (tx) => presentYear(await loadYear(tx, req.auth.schoolId, id))),

    create: (req, input) =>
      guard(
        () =>
          req.tenant(async (tx) => {
            const { schoolId, userId } = req.auth;
            const row = await tx.academicYear.create({
              data: {
                schoolId,
                name: input.name,
                startDate: toDate(input.startDate),
                endDate: toDate(input.endDate),
                updatedById: userId,
              },
            });
            await yearAudit(tx, req, 'created', row);
            return presentYear(row);
          }),
        'An academic year with this name already exists',
      ),

    update: (req, id, { version, ...input }) =>
      guard(
        () =>
          req.tenant(async (tx) => {
            const { schoolId, userId } = req.auth;
            const before = await assertYearOpen(tx, schoolId, id);
            await updateVersioned(tx, 'academicYear', {
              schoolId,
              id,
              version,
              archivable: false,
              data: {
                ...(input.name && { name: input.name }),
                ...dates(input),
                updatedById: userId,
              },
            });
            const after = await loadYear(tx, schoolId, id);
            await yearAudit(tx, req, 'updated', after, before);
            return presentYear(after);
          }),
        'An academic year with this name already exists',
      ),

    /** PLANNED → ACTIVE. Only one year can be active; the previous one must be closed first. */
    activate: (req, id, { version }) =>
      guard(
        () =>
          req.tenant(async (tx) => {
            const { schoolId, userId } = req.auth;
            const before = await loadYear(tx, schoolId, id);
            if (before.status !== 'PLANNED') {
              throw new ApiError(
                409,
                ERROR_CODES.INVALID_STATE_TRANSITION,
                `Only a planned academic year can be activated (this one is ${before.status.toLowerCase()})`,
              );
            }
            const other = await tx.academicYear.findFirst({
              where: { schoolId, status: 'ACTIVE' },
              select: { name: true },
            });
            if (other) throw conflict(`Close the active academic year "${other.name}" first`);
            await updateVersioned(tx, 'academicYear', {
              schoolId,
              id,
              version,
              archivable: false,
              data: { status: 'ACTIVE', updatedById: userId },
            });
            const after = await loadYear(tx, schoolId, id);
            await yearAudit(tx, req, 'activated', after, before);
            return presentYear(after);
          }),
        'Another academic year is already active',
      ),

    /** ACTIVE → CLOSED. From then on nothing that belongs to the year can change. */
    close: (req, id, { version }) =>
      guard(() =>
        req.tenant(async (tx) => {
          const { schoolId, userId } = req.auth;
          const before = await loadYear(tx, schoolId, id);
          if (before.status !== 'ACTIVE') {
            throw new ApiError(
              409,
              ERROR_CODES.INVALID_STATE_TRANSITION,
              `Only the active academic year can be closed (this one is ${before.status.toLowerCase()})`,
            );
          }
          await updateVersioned(tx, 'academicYear', {
            schoolId,
            id,
            version,
            archivable: false,
            data: {
              status: 'CLOSED',
              closedAt: new Date(),
              closedById: userId,
              updatedById: userId,
            },
          });
          const after = await loadYear(tx, schoolId, id);
          await yearAudit(tx, req, 'closed', after, before);
          return presentYear(after);
        }),
      ),

    /** The year's periods in date order: the school calendar for that year. */
    calendar: (req, id) =>
      req.tenant(async (tx) => {
        const { schoolId } = req.auth;
        const year = await loadYear(tx, schoolId, id);
        const rows = await tx.term.findMany({
          where: { schoolId, academicYearId: id, archivedAt: null },
          orderBy: [{ startDate: 'asc' }, { sequence: 'asc' }],
        });
        return { year: presentYear(year), periods: rows.map(presentTerm) };
      }),

    /**
     * Starts the next year from an existing one: a new PLANNED year, optionally with the periods
     * (dates moved by the distance between the two start dates) and the classes with their
     * sections, subjects and teachers. The source year is never changed.
     */
    rollover: (req, id, input) =>
      guard(
        () =>
          req.tenant(async (tx) => {
            const { schoolId, userId } = req.auth;
            const source = await loadYear(tx, schoolId, id);
            const created = await tx.academicYear.create({
              data: {
                schoolId,
                name: input.name,
                startDate: toDate(input.startDate),
                endDate: toDate(input.endDate),
                updatedById: userId,
              },
            });
            const counts = {
              periods: 0,
              classes: 0,
              sections: 0,
              subjects: 0,
              teachers: 0,
              skippedClasses: 0,
            };

            if (input.copyTerms) {
              const shift = created.startDate.getTime() - source.startDate.getTime();
              const rows = await tx.term.findMany({
                where: { schoolId, academicYearId: id, archivedAt: null },
              });
              for (const t of rows) {
                await tx.term.create({
                  data: {
                    schoolId,
                    academicYearId: created.id,
                    name: t.name,
                    kind: t.kind,
                    sequence: t.sequence,
                    startDate: new Date(t.startDate.getTime() + shift),
                    endDate: new Date(t.endDate.getTime() + shift),
                    updatedById: userId,
                  },
                });
                counts.periods += 1;
              }
            }

            if (input.copyClasses) {
              const active = new Set(
                (
                  await tx.schoolMembership.findMany({
                    where: { schoolId, status: 'ACTIVE' },
                    select: { id: true },
                  })
                ).map((m) => m.id),
              );
              const liveRooms = new Set(
                (
                  await tx.classroom.findMany({
                    where: { schoolId, archivedAt: null },
                    select: { id: true },
                  })
                ).map((r) => r.id),
              );
              const sourceClasses = await tx.schoolClass.findMany({
                where: { schoolId, academicYearId: id, archivedAt: null },
                include: {
                  gradeLevel: { select: { archivedAt: true } },
                  sections: { where: { archivedAt: null } },
                  subjects: {
                    where: { subject: { archivedAt: null } },
                    include: { teachers: true },
                  },
                },
                orderBy: { name: 'asc' },
              });
              for (const c of sourceClasses) {
                if (c.gradeLevel.archivedAt) {
                  counts.skippedClasses += 1;
                  continue;
                }
                const room = (rid) => (rid && liveRooms.has(rid) ? rid : null);
                const next = await tx.schoolClass.create({
                  data: {
                    schoolId,
                    academicYearId: created.id,
                    gradeLevelId: c.gradeLevelId,
                    name: c.name,
                    capacity: c.capacity,
                    status: c.status,
                    classTeacherId:
                      c.classTeacherId && active.has(c.classTeacherId) ? c.classTeacherId : null,
                    classroomId: room(c.classroomId),
                    updatedById: userId,
                  },
                });
                counts.classes += 1;
                for (const s of c.sections) {
                  await tx.classSection.create({
                    data: {
                      schoolId,
                      classId: next.id,
                      name: s.name,
                      capacity: s.capacity,
                      classroomId: room(s.classroomId),
                      updatedById: userId,
                    },
                  });
                  counts.sections += 1;
                }
                for (const cs of c.subjects) {
                  const copy = await tx.classSubject.create({
                    data: {
                      schoolId,
                      classId: next.id,
                      subjectId: cs.subjectId,
                      isCompulsory: cs.isCompulsory,
                      updatedById: userId,
                    },
                  });
                  counts.subjects += 1;
                  for (const t of cs.teachers.filter((x) => active.has(x.membershipId))) {
                    await tx.teacherAssignment.create({
                      data: {
                        schoolId,
                        classSubjectId: copy.id,
                        membershipId: t.membershipId,
                        updatedById: userId,
                      },
                    });
                    counts.teachers += 1;
                  }
                }
              }
            }

            await yearAudit(tx, req, 'rolled_over', created, source, {
              sourceYearId: id,
              ...counts,
              copyTerms: input.copyTerms,
              copyClasses: input.copyClasses,
            });
            return { year: presentYear(created), copied: counts };
          }),
        'An academic year with this name already exists',
      ),
  };

  // ── Curriculum and assignments ───────────────────────────────────────────────────────────
  /** Replaces a set of (subject, compulsory) rows: removes the missing, adds the new, updates flags. */
  async function replaceSubjectSet(
    tx,
    req,
    { model, ownerKey, ownerId, wanted, view, beforeRemove },
  ) {
    const { schoolId, userId } = req.auth;
    const ids = wanted.map((w) => w.subjectId);
    const live = await tx.subject.findMany({
      where: { schoolId, id: { in: ids }, archivedAt: null },
      select: { id: true },
    });
    if (live.length !== ids.length) {
      throw ruleViolation('A subject does not exist in this school or is archived');
    }
    const existing = await tx[model].findMany({ where: { schoolId, [ownerKey]: ownerId } });
    const byId = new Map(existing.map((e) => [e.subjectId, e]));
    const want = new Map(wanted.map((w) => [w.subjectId, w]));
    const removed = existing.filter((e) => !want.has(e.subjectId));
    if (removed.length) {
      await beforeRemove?.(tx, removed);
      await tx[model].deleteMany({ where: { schoolId, id: { in: removed.map((r) => r.id) } } });
    }
    for (const w of wanted) {
      const had = byId.get(w.subjectId);
      if (!had) {
        await tx[model].create({
          data: {
            schoolId,
            [ownerKey]: ownerId,
            subjectId: w.subjectId,
            isCompulsory: w.isCompulsory,
            updatedById: userId,
          },
        });
      } else if (had.isCompulsory !== w.isCompulsory) {
        await tx[model].update({
          where: { id: had.id },
          data: { isCompulsory: w.isCompulsory, updatedById: userId },
        });
      }
    }
    const rows = await tx[model].findMany({
      where: { schoolId, [ownerKey]: ownerId },
      orderBy: { createdAt: 'asc' },
    });
    return { before: existing.map(view), after: rows.map(view), rows };
  }

  const curriculum = {
    list: (req, gradeLevelId) =>
      req.tenant(async (tx) => {
        const { schoolId } = req.auth;
        await findOneGrade(tx, schoolId, gradeLevelId);
        return (await tx.gradeLevelSubject.findMany({ where: { schoolId, gradeLevelId } })).map(
          presentGradeSubject,
        );
      }),

    set: (req, gradeLevelId, { subjects: wanted }) =>
      guard(() =>
        req.tenant(async (tx) => {
          const { schoolId } = req.auth;
          await findOneGrade(tx, schoolId, gradeLevelId, true);
          const r = await replaceSubjectSet(tx, req, {
            model: 'gradeLevelSubject',
            ownerKey: 'gradeLevelId',
            ownerId: gradeLevelId,
            wanted,
            view: presentGradeSubject,
          });
          await auditSchool(tx, schoolId, {
            action: 'grade_level.curriculum_set',
            entityType: 'grade_level',
            entityId: gradeLevelId,
            before: r.before,
            after: r.after,
            ...req.audit,
          });
          return r.after;
        }),
      ),
  };

  async function findOneGrade(tx, schoolId, id, mustBeLive = false) {
    const g = await tx.gradeLevel.findFirst({ where: { schoolId, id } });
    if (!g) throw ApiError.notFound('Grade level not found');
    if (mustBeLive && g.archivedAt) throw conflict('This grade level is archived');
    return g;
  }

  async function loadLiveClass(tx, schoolId, id) {
    const c = await tx.schoolClass.findFirst({ where: { schoolId, id } });
    if (!c) throw ApiError.notFound('Class not found');
    if (c.archivedAt) throw conflict('This class is archived');
    return c;
  }

  const classSubjects = {
    list: (req, classId) =>
      req.tenant(async (tx) => {
        const { schoolId } = req.auth;
        const cls = await tx.schoolClass.findFirst({ where: { schoolId, id: classId } });
        if (!cls) throw ApiError.notFound('Class not found');
        const rows = await tx.classSubject.findMany({
          where: { schoolId, classId },
          include: { teachers: true },
          orderBy: { createdAt: 'asc' },
        });
        return rows.map((r) => ({
          ...presentClassSubject(r),
          teachers: r.teachers.map(presentTeacherAssignment),
        }));
      }),

    set: (req, classId, { subjects: wanted }) =>
      guard(() =>
        req.tenant(async (tx) => {
          const { schoolId } = req.auth;
          const cls = await loadLiveClass(tx, schoolId, classId);
          await assertYearOpen(tx, schoolId, cls.academicYearId);
          const r = await replaceSubjectSet(tx, req, {
            model: 'classSubject',
            ownerKey: 'classId',
            ownerId: classId,
            wanted,
            view: presentClassSubject,
            // Teachers of a subject that leaves the class leave with it.
            beforeRemove: async (t, removed) => {
              const where = { schoolId, classSubjectId: { in: removed.map((x) => x.id) } };
              if (await t.timetableEntry.count({ where })) {
                throw ruleViolation(
                  'A subject being removed still has timetable lessons. Remove those first.',
                );
              }
              await t.teacherAssignment.deleteMany({ where });
            },
          });
          await auditSchool(tx, schoolId, {
            action: 'class.subjects_set',
            entityType: 'class',
            entityId: classId,
            before: r.before,
            after: r.after,
            ...req.audit,
          });
          return r.after;
        }),
      ),

    /** Adds the grade level's curriculum subjects the class does not have yet. Nothing is removed. */
    applyCurriculum: (req, classId) =>
      guard(() =>
        req.tenant(async (tx) => {
          const { schoolId, userId } = req.auth;
          const cls = await loadLiveClass(tx, schoolId, classId);
          await assertYearOpen(tx, schoolId, cls.academicYearId);
          const wanted = await tx.gradeLevelSubject.findMany({
            where: { schoolId, gradeLevelId: cls.gradeLevelId, subject: { archivedAt: null } },
          });
          const have = new Set(
            (
              await tx.classSubject.findMany({
                where: { schoolId, classId },
                select: { subjectId: true },
              })
            ).map((r) => r.subjectId),
          );
          const added = wanted.filter((w) => !have.has(w.subjectId));
          for (const w of added) {
            await tx.classSubject.create({
              data: {
                schoolId,
                classId,
                subjectId: w.subjectId,
                isCompulsory: w.isCompulsory,
                updatedById: userId,
              },
            });
          }
          await auditSchool(tx, schoolId, {
            action: 'class.curriculum_applied',
            entityType: 'class',
            entityId: classId,
            metadata: { added: added.length },
            ...req.audit,
          });
          const rows = await tx.classSubject.findMany({ where: { schoolId, classId } });
          return { added: added.length, subjects: rows.map(presentClassSubject) };
        }),
      ),

    /** Replaces the teachers of one subject in one class. */
    setTeachers: (req, classSubjectId, { membershipIds }) =>
      guard(() =>
        req.tenant(async (tx) => {
          const { schoolId, userId } = req.auth;
          const cs = await tx.classSubject.findFirst({ where: { schoolId, id: classSubjectId } });
          if (!cs) throw ApiError.notFound('Class subject not found');
          const cls = await loadLiveClass(tx, schoolId, cs.classId);
          await assertYearOpen(tx, schoolId, cls.academicYearId);
          for (const m of membershipIds) await assertActiveMember(tx, schoolId, m, 'A teacher');
          const existing = await tx.teacherAssignment.findMany({
            where: { schoolId, classSubjectId },
          });
          const keep = new Set(membershipIds);
          const drop = existing.filter((e) => !keep.has(e.membershipId));
          if (drop.length) {
            await tx.teacherAssignment.deleteMany({
              where: { schoolId, id: { in: drop.map((d) => d.id) } },
            });
          }
          const had = new Set(existing.map((e) => e.membershipId));
          for (const membershipId of membershipIds.filter((m) => !had.has(m))) {
            await tx.teacherAssignment.create({
              data: { schoolId, classSubjectId, membershipId, updatedById: userId },
            });
          }
          const rows = await tx.teacherAssignment.findMany({ where: { schoolId, classSubjectId } });
          await auditSchool(tx, schoolId, {
            action: 'class_subject.teachers_set',
            entityType: 'class_subject',
            entityId: classSubjectId,
            before: existing.map(presentTeacherAssignment),
            after: rows.map(presentTeacherAssignment),
            ...req.audit,
          });
          return rows.map(presentTeacherAssignment);
        }),
      ),
  };

  // ── Everything the screens need in one read ──────────────────────────────────────────────
  async function structure(req, { academicYearId } = {}) {
    return req.tenant(async (tx) => {
      const { schoolId } = req.auth;
      const live = { schoolId, archivedAt: null };
      const allYears = await tx.academicYear.findMany({
        where: { schoolId },
        orderBy: { startDate: 'desc' },
      });
      const selected = academicYearId
        ? allYears.find((y) => y.id === academicYearId)
        : (allYears.find((y) => y.status === 'ACTIVE') ?? allYears[0]);
      if (academicYearId && !selected) throw ApiError.notFound('Academic year not found');
      const yearId = selected?.id ?? null;
      // A school without any year has no periods or classes: the nil id matches nothing.
      const inYear = { academicYearId: yearId ?? '00000000-0000-0000-0000-000000000000' };

      const [levels, grades, gradeSubjects, rooms, subs, periods, classRows] = await Promise.all([
        tx.educationLevel.findMany({
          where: live,
          orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
        }),
        tx.gradeLevel.findMany({ where: live, orderBy: [{ sequence: 'asc' }, { name: 'asc' }] }),
        tx.gradeLevelSubject.findMany({ where: { schoolId } }),
        tx.classroom.findMany({ where: live, orderBy: { code: 'asc' } }),
        tx.subject.findMany({ where: live, orderBy: { code: 'asc' } }),
        tx.term.findMany({
          where: { ...live, ...inYear },
          orderBy: [{ startDate: 'asc' }, { sequence: 'asc' }],
        }),
        tx.schoolClass.findMany({ where: { ...live, ...inYear }, orderBy: { name: 'asc' } }),
      ]);
      const classIds = classRows.map((c) => c.id);
      const [sectionRows, classSubjectRows] = await Promise.all([
        tx.classSection.findMany({
          where: { ...live, classId: { in: classIds } },
          orderBy: { name: 'asc' },
        }),
        tx.classSubject.findMany({ where: { schoolId, classId: { in: classIds } } }),
      ]);
      const assignments = await tx.teacherAssignment.findMany({
        where: { schoolId, classSubjectId: { in: classSubjectRows.map((c) => c.id) } },
      });
      // Names of colleagues who can teach (active members): shown next to classes and subjects.
      const members = (
        await tx.schoolMembership.findMany({
          where: { schoolId, status: 'ACTIVE' },
          select: { id: true, user: { select: { fullName: true } } },
        })
      )
        .map((m) => ({ id: m.id, fullName: m.user.fullName }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName));

      return {
        academicYearId: yearId,
        years: allYears.map(presentYear),
        educationLevels: levels.map(presentEducationLevel),
        gradeLevels: grades.map(presentGradeLevel),
        gradeSubjects: gradeSubjects.map(presentGradeSubject),
        classrooms: rooms.map(presentClassroom),
        subjects: subs.map(presentSubject),
        terms: periods.map(presentTerm),
        classes: classRows.map(presentClass),
        sections: sectionRows.map(presentSection),
        classSubjects: classSubjectRows.map(presentClassSubject),
        teacherAssignments: assignments.map(presentTeacherAssignment),
        members,
      };
    });
  }

  return {
    years,
    terms,
    educationLevels,
    gradeLevels,
    classrooms,
    subjects,
    classes,
    sections,
    curriculum,
    classSubjects,
    structure,
    present,
  };
}
