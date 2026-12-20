/**
 * Turns an event into notification rows INSIDE the caller's transaction: a message exists if and
 * only if the thing it reports was committed (a transactional outbox). Sending happens later, in
 * the worker. A dedupe key per event, person and channel means nobody is told twice.
 */
import { EVENTS, render } from './events.js';

const GUARDIAN_FLAG = {
  ATTENDANCE: 'notifyAttendance',
  RESULTS: 'notifyResults',
  FEES: 'notifyFees',
  PAYMENT: 'notifyFees',
};

const fullName = (s) => [s.firstName, s.otherNames, s.lastName].filter(Boolean).join(' ');

/**
 * The people to tell about each student: verified guardians who want this kind of message, and
 * (unless `guardiansOnly`) the student's own login.
 */
export async function studentRecipients(
  tx,
  schoolId,
  studentIds,
  category,
  { guardiansOnly = false } = {},
) {
  if (!studentIds.length) return [];
  const students = await tx.student.findMany({
    where: { schoolId, id: { in: studentIds }, archivedAt: null },
    include: {
      membership: { include: { user: { select: { email: true, fullName: true } } } },
      guardians: {
        where: { verifiedAt: { not: null }, guardian: { archivedAt: null } },
        include: {
          guardian: {
            include: { membership: { include: { user: { select: { email: true } } } } },
          },
        },
      },
    },
  });
  const out = [];
  for (const s of students) {
    const about = { studentId: s.id, studentName: fullName(s) };
    for (const { guardian: g } of s.guardians) {
      const flag = GUARDIAN_FLAG[category];
      if (flag && !g[flag]) continue;
      if (g.membership) {
        if (g.membership.status === 'SUSPENDED') continue;
        out.push({
          ...about,
          membershipId: g.membershipId,
          email: g.membership.user.email,
          name: g.fullName,
        });
      } else {
        out.push({
          ...about,
          guardianId: g.id,
          email: g.preferredChannel === 'EMAIL' ? g.email : null,
          sms: g.preferredChannel === 'SMS' && Boolean(g.phone),
          name: g.fullName,
        });
      }
    }
    if (!guardiansOnly && s.membership && s.membership.status !== 'SUSPENDED') {
      out.push({
        ...about,
        membershipId: s.membershipId,
        email: s.membership.user.email,
        name: s.membership.user.fullName,
      });
    }
  }
  // Events about a child are told once per child (two siblings, two messages); an announcement
  // once per person.
  if (category === 'ANNOUNCEMENT') return out;
  return out.map((r) => ({ ...r, dedupe: r.studentId }));
}

/** Active members (not merely invited) as recipients, optionally filtered by their role keys. */
export async function memberRecipients(tx, schoolId, keep = () => true) {
  const rows = await tx.schoolMembership.findMany({
    where: { schoolId, status: 'ACTIVE' },
    include: {
      user: { select: { email: true, fullName: true } },
      userRoles: { where: { role: { archivedAt: null } }, include: { role: true } },
    },
  });
  return rows
    .filter((m) => keep(m.userRoles.map((r) => r.role.key)))
    .map((m) => ({ membershipId: m.id, email: m.user.email, name: m.user.fullName }));
}

/** Staff = anyone holding a role other than Student or Parent. */
export const isStaffRoles = (keys) => keys.some((k) => k !== 'STUDENT' && k !== 'PARENT');

/**
 * @param recipients each with `membershipId` or `guardianId`, plus `email`, `name`, and
 *   optionally `studentName` and `dedupe` (extra key part).
 * @returns number of rows created (already-told people are not counted).
 */
export async function enqueue(tx, schoolId, { event, key, sourceId, vars = {}, recipients }) {
  if (!recipients.length) return 0;
  const def = EVENTS[event];
  const { category } = def;
  const [custom, prefs] = await Promise.all([
    tx.notificationTemplate.findFirst({ where: { schoolId, event } }),
    tx.notificationPreference.findMany({
      where: {
        schoolId,
        category,
        membershipId: { in: recipients.map((r) => r.membershipId).filter(Boolean) },
      },
    }),
  ]);
  const prefOf = new Map(prefs.map((p) => [p.membershipId, p]));
  const now = new Date();
  const rows = [];
  for (const r of recipients) {
    const all = { ...vars, ...(r.studentName && { student: r.studentName }) };
    const who = r.membershipId ?? r.guardianId;
    const base = {
      schoolId,
      category,
      membershipId: r.membershipId ?? null,
      recipientName: r.name.slice(0, 200),
      subject: render(custom?.subject ?? def.subject, all).slice(0, 200),
      body: render(custom?.body ?? def.body, all).slice(0, 4200),
      link: def.link,
      sourceId: sourceId ?? null,
      nextAttemptAt: now,
    };
    const dedupeKey = (channel) => `${key}:${r.dedupe ?? ''}:${who}:${channel}`.slice(0, 200);
    const add = (channel, status, extra = {}) =>
      rows.push({ ...base, channel, status, dedupeKey: dedupeKey(channel), ...extra });
    const pref = prefOf.get(r.membershipId);
    if (r.membershipId && pref?.inApp !== false) add('IN_APP', 'DELIVERED');
    if (r.email && pref?.email !== false) add('EMAIL', 'QUEUED', { recipientEmail: r.email });
    else if (!r.membershipId) {
      add(r.sms ? 'SMS' : 'EMAIL', 'SKIPPED', {
        lastError: r.sms
          ? 'No SMS provider is configured'
          : 'No e-mail address, or the guardian does not prefer e-mail',
      });
    }
  }
  if (!rows.length) return 0;
  const { count } = await tx.notification.createMany({ data: rows, skipDuplicates: true });
  return count;
}
