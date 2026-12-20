/** Writing, publishing and reading announcements. */
import { ERROR_CODES } from '@sms/shared';
import { z } from 'zod';
import { ApiError } from '../../utils/ApiError.js';
import { portalStudents, studentScope } from '../access/studentScope.js';
import { record, ruleViolation } from '../students/core.js';
import { enqueue, isStaffRoles, memberRecipients, studentRecipients } from './notify.js';

export const AUDIENCES = ['EVERYONE', 'STAFF', 'PARENTS', 'STUDENTS', 'CLASS'];

const fields = {
  title: z.string().trim().min(1).max(150),
  body: z.string().trim().min(1).max(4000),
  audience: z.enum(AUDIENCES),
  classId: z.string().uuid().nullable().default(null),
  publishAt: z.string().datetime().nullable().default(null),
};
const classRule = (v) => (v.audience === 'CLASS') === Boolean(v.classId);
const CLASS_MESSAGE = 'Choose a class for a class announcement, and no class otherwise';

export const announcementSchema = z
  .object({ ...fields, draft: z.boolean().default(false) })
  .strict()
  .refine(classRule, CLASS_MESSAGE);
/** What a device may queue offline: published (or scheduled) once the server accepts it. */
export const offlineAnnouncementSchema = z.object(fields).strict().refine(classRule, CLASS_MESSAGE);

export const presentAnnouncement = (a) => ({
  id: a.id,
  title: a.title,
  body: a.body,
  audience: a.audience,
  classId: a.classId,
  className: a.class ? `${a.class.gradeLevel.name} – ${a.class.name}` : null,
  status: a.status,
  source: a.source,
  authorId: a.authorId,
  publishAt: a.publishAt?.toISOString() ?? null,
  publishedAt: a.publishedAt?.toISOString() ?? null,
  version: a.version,
  createdAt: a.createdAt.toISOString(),
  updatedAt: a.updatedAt.toISOString(),
});
export const ANNOUNCEMENT_INCLUDE = { class: { include: { gradeLevel: true } } };

const forbidden = (message) => new ApiError(403, ERROR_CODES.FORBIDDEN, message);

/** Managers may write to any audience, teachers only to classes they teach. */
export async function assertMayAnnounce(tx, auth, { audience, classId }) {
  if (auth.permissions.has('announcements.manage')) return;
  if (auth.permissions.has('announcements.class') && audience === 'CLASS') {
    const scope = await studentScope(tx, auth);
    if (scope.all || scope.classIds.includes(classId)) return;
  }
  throw forbidden('You may announce only to the classes you teach');
}

async function recipientsOf(tx, schoolId, { audience, classId }) {
  const activeStudents = async () =>
    (
      await tx.student.findMany({
        where: { schoolId, archivedAt: null, status: 'ACTIVE' },
        select: { id: true },
      })
    ).map((s) => s.id);
  const parents = async () =>
    studentRecipients(tx, schoolId, await activeStudents(), 'ANNOUNCEMENT', {
      guardiansOnly: true,
    });

  if (audience === 'STAFF') return memberRecipients(tx, schoolId, isStaffRoles);
  if (audience === 'PARENTS') return parents();
  if (audience === 'STUDENTS') {
    const rows = await tx.student.findMany({
      where: { schoolId, archivedAt: null, status: 'ACTIVE', membershipId: { not: null } },
      include: { membership: { include: { user: true } } },
    });
    return rows
      .filter((s) => s.membership.status !== 'SUSPENDED')
      .map((s) => ({
        membershipId: s.membershipId,
        email: s.membership.user.email,
        name: s.membership.user.fullName,
      }));
  }
  if (audience === 'EVERYONE') {
    const members = await memberRecipients(tx, schoolId);
    const emailOnly = (await parents()).filter((r) => !r.membershipId);
    return [...members, ...emailOnly];
  }
  const [enrolled, klass, assigned] = await Promise.all([
    tx.enrollment.findMany({
      where: { schoolId, classId, endDate: null },
      select: { studentId: true },
    }),
    tx.schoolClass.findFirst({ where: { schoolId, id: classId } }),
    tx.teacherAssignment.findMany({
      where: { schoolId, classSubject: { classId } },
      select: { membershipId: true },
    }),
  ]);
  const teacherIds = new Set(
    [klass?.classTeacherId, ...assigned.map((a) => a.membershipId)].filter(Boolean),
  );
  const teachers = (await memberRecipients(tx, schoolId)).filter((m) =>
    teacherIds.has(m.membershipId),
  );
  const families = await studentRecipients(
    tx,
    schoolId,
    enrolled.map((e) => e.studentId),
    'ANNOUNCEMENT',
  );
  return [...families, ...teachers];
}

/** Marks a row published and queues the messages. */
export async function publish(tx, schoolId, row, now = new Date()) {
  const saved = await tx.announcement.update({
    where: { schoolId_id: { schoolId, id: row.id } },
    data: { status: 'PUBLISHED', publishedAt: now, version: { increment: 1 } },
    include: ANNOUNCEMENT_INCLUDE,
  });
  await enqueue(tx, schoolId, {
    event: 'announcement.published',
    key: `announcement:${row.id}`,
    sourceId: row.id,
    vars: { title: row.title, body: row.body },
    recipients: await recipientsOf(tx, schoolId, row),
  });
  return saved;
}

export async function createAnnouncement(tx, auth, audit, input, { id, source = 'ONLINE' } = {}) {
  const { schoolId } = auth;
  await assertMayAnnounce(tx, auth, input);
  if (input.classId) {
    const klass = await tx.schoolClass.findFirst({ where: { schoolId, id: input.classId } });
    if (!klass) throw ruleViolation('That class does not exist');
  }
  const later = Boolean(input.publishAt) && new Date(input.publishAt) > new Date();
  let row = await tx.announcement.create({
    data: {
      ...(id && { id }),
      schoolId,
      title: input.title,
      body: input.body,
      audience: input.audience,
      classId: input.classId,
      status: !input.draft && later ? 'SCHEDULED' : 'DRAFT',
      publishAt: input.publishAt ? new Date(input.publishAt) : null,
      source,
      authorId: auth.userId,
    },
    include: ANNOUNCEMENT_INCLUDE,
  });
  if (!input.draft && !later) row = await publish(tx, schoolId, row);
  await record(
    tx,
    { schoolId, audit },
    `announcement.${row.status.toLowerCase()}`,
    'announcement',
    row,
    { after: { title: row.title, audience: row.audience } },
  );
  return row;
}

/** What this user may read. Managers see everything, others what was published to them. */
export async function visibleWhere(tx, auth) {
  const { permissions: p, schoolId } = auth;
  if (p.has('announcements.manage')) return {};
  const [scope, portal] = await Promise.all([studentScope(tx, auth), portalStudents(tx, auth)]);
  const staff = !p.has('portal.view') || p.has('students.read.all');
  const placed = await tx.enrollment.findMany({
    where: { schoolId, endDate: null, studentId: { in: [...portal.self, ...portal.children] } },
    select: { classId: true },
  });
  const audiences = [
    'EVERYONE',
    ...(staff ? ['STAFF'] : []),
    ...(portal.children.length ? ['PARENTS'] : []),
    ...(portal.self.length ? ['STUDENTS'] : []),
  ];
  const classIds = [...(scope.classIds ?? []), ...placed.map((e) => e.classId)];
  return {
    OR: [
      { status: 'PUBLISHED', audience: { in: audiences } },
      scope.all
        ? { status: 'PUBLISHED', audience: 'CLASS' }
        : { status: 'PUBLISHED', classId: { in: classIds } },
      { authorId: auth.userId },
    ],
  };
}
