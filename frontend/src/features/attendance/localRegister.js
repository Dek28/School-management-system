import { DEFAULT_ATTENDANCE_SETTINGS, attendanceId } from '@sms/shared';
import { createRepository } from '../../offline/repository.js';
import { fullNameOf } from '../students/common.js';

/**
 * Attendance from what this device holds. Marking works the same with or without a connection:
 * it is saved here (with a queued operation, in one transaction) and synchronised afterwards.
 */
export async function readSetup(db) {
  const [config, enrollments] = await Promise.all([
    db.schoolConfig.toArray(),
    db.enrollments.toArray(),
  ]);
  const of = (type) => config.filter((c) => c.entityType === type);
  const grades = new Map(of('academic.grade').map((g) => [g.id, g]));
  const years = new Map(of('academic.year').map((y) => [y.id, y]));
  // Classes with downloaded students, i.e. the ones this user works with.
  const withStudents = new Set(enrollments.filter((e) => !e.endDate).map((e) => e.classId));
  const classes = of('academic.class')
    .filter((c) => withStudents.has(c.id) && years.get(c.academicYearId)?.status !== 'CLOSED')
    .map((c) => ({ id: c.id, name: `${grades.get(c.gradeLevelId)?.name ?? ''} – ${c.name}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    classes,
    settings: of('attendance.settings')[0] ?? DEFAULT_ATTENDANCE_SETTINGS,
    weekStartsOn: of('school.settings')[0]?.weekStartsOn ?? 6,
  };
}

export async function readRegister(db, { classId, date, session }) {
  const [enrollments, records, ops] = await Promise.all([
    db.enrollments.where('classId').equals(classId).toArray(),
    db.attendance.where('[classId+date]').equals([classId, date]).toArray(),
    db.outbox.where('entityType').equals('attendance').toArray(),
  ]);
  const running = enrollments.filter(
    (e) => e.startDate <= date && (!e.endDate || e.endDate >= date),
  );
  const students = new Map(
    (await db.students.bulkGet(running.map((e) => e.studentId)))
      .filter((s) => s && !s.archivedAt)
      .map((s) => [s.id, s]),
  );
  const byEnrollment = new Map(
    records.filter((r) => r.session === session).map((r) => [r.enrollmentId, r]),
  );
  const errors = new Map(ops.filter((o) => o.lastError).map((o) => [o.entityId, o.lastError]));
  return running
    .filter((e) => students.has(e.studentId))
    .map((e) => {
      const s = students.get(e.studentId);
      const record = byEnrollment.get(e.id) ?? null;
      return {
        enrollmentId: e.id,
        studentId: s.id,
        fullName: fullNameOf(s),
        sortName: `${s.lastName} ${s.firstName}`.toLowerCase(),
        admissionNo: s.admissionNo ?? '',
        record,
        error: record ? (errors.get(record.id) ?? null) : null,
      };
    })
    .sort((a, b) => a.sortName.localeCompare(b.sortName));
}

/**
 * Saves the marks that differ from what is stored. `marks`: [{ enrollmentId, studentId, status,
 * remark }]. All of them are stored or none. Returns how many changed.
 */
export async function saveRegister(db, deviceId, { classId, date, session }, marks) {
  const repo = createRepository(db, { table: 'attendance', entityType: 'attendance', deviceId });
  return db.transaction('rw', db.attendance, db.outbox, async () => {
    let changed = 0;
    for (const m of marks) {
      const id = attendanceId(m.enrollmentId, date, session);
      const remark = m.remark?.trim() || null;
      const existing = await repo.get(id);
      if (!existing) {
        await repo.create({
          id,
          enrollmentId: m.enrollmentId,
          studentId: m.studentId,
          classId,
          date,
          session,
          status: m.status,
          remark,
        });
      } else if (existing.status !== m.status || (existing.remark ?? null) !== remark) {
        await repo.update({ id, status: m.status, remark });
      } else {
        continue;
      }
      changed += 1;
    }
    return changed;
  });
}
