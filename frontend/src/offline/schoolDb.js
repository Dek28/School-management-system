import Dexie from 'dexie';

/**
 * Per-school, per-user local database `sms::<schoolId>::<userId>` (docs/OFFLINE_ARCHITECTURE.md §3).
 * Switching school or user opens a different database, so records never mix.
 *
 * Every syncable record carries `schoolId`, `version`, `_syncState` and `_baseVersion`.
 * Reference and domain stores are created now so other modules only fill them; until the sync
 * engine and the modules exist they stay empty.
 */
export const SCHOOL_DB_VERSION = 2;

export const STORES = Object.freeze({
  meta: 'key',
  context: 'key',
  // Last downloaded copies of authorised API views (school profile, dashboard), with savedAt.
  snapshots: 'key',
  academicYears: 'id, schoolId',
  terms: 'id, schoolId, academicYearId',
  classes: 'id, schoolId, academicYearId',
  sections: 'id, schoolId, classId',
  subjects: 'id, schoolId',
  classSubjects: 'id, schoolId, classId, subjectId',
  teacherAssignments: 'id, schoolId, teacherId, classId',
  students: 'id, schoolId, classId, _syncState',
  enrollments: 'id, schoolId, studentId, classId',
  guardians: 'id, schoolId',
  attendance: 'id, schoolId, [classId+date], studentId, _syncState',
  timetableEntries: 'id, schoolId, classId, teacherId',
  events: 'id, schoolId, startsAt',
  examResults: 'id, schoolId, examId, studentId, _syncState',
  paymentsProvisional: 'id, schoolId, studentId, _syncState',
  // Synchronised from the synchronisation module as entity "test.note".
  testRecords: 'id, schoolId, _syncState, createdAtLocal',
  outbox: 'opId, status, entityType, [entityType+entityId], createdAtLocal',
  conflicts: 'id, entityType, status',
});

/** Stores holding records the user can see (counts shown on the Offline page). */
/** Version 2: school configuration downloaded by the sync engine. */
export const STORES_V2 = Object.freeze({
  schoolConfig: 'id, entityType',
});

/** Version 3: announcements written without a connection. */
export const STORES_V3 = Object.freeze({
  announcementsQueued: 'id, schoolId, _syncState',
});

/** Version 4: copies to lend and loans recorded without a connection. */
export const STORES_V4 = Object.freeze({
  libraryCopies: 'id, barcode',
  libraryCirculation: 'id, schoolId, _syncState',
});

/** Version 5: stock items and goods in or out recorded without a connection. */
export const STORES_V5 = Object.freeze({
  inventoryItems: 'id, code',
  inventoryMovements: 'id, schoolId, _syncState',
});

/** Version 6: last copy of non-confidential reports, to read without a connection. */
export const STORES_V6 = Object.freeze({
  reportCache: 'id',
});

/** Where each synchronised entity type lives on the device. */
export const ENTITY_STORES = Object.freeze({
  'test.note': 'testRecords',
  student: 'students',
  enrollment: 'enrollments',
  attendance: 'attendance',
  'attendance.settings': 'schoolConfig',
  'school.settings': 'schoolConfig',
  'timetable.settings': 'schoolConfig',
  'timetable.period': 'schoolConfig',
  'timetable.lesson': 'timetableEntries',
  'timetable.substitution': 'schoolConfig',
  'calendar.event': 'events',
  'grading.settings': 'schoolConfig',
  'grading.band': 'schoolConfig',
  exam: 'schoolConfig',
  'exam.paper': 'schoolConfig',
  'exam.mark': 'examResults',
  'finance.settings': 'schoolConfig',
  'payment.method': 'schoolConfig',
  'payment.provisional': 'paymentsProvisional',
  'announcement.request': 'announcementsQueued',
  'inventory.item': 'inventoryItems',
  'inventory.movement': 'inventoryMovements',
  'library.copy': 'libraryCopies',
  'library.circulation': 'libraryCirculation',
  'school.branch': 'schoolConfig',
  'school.module': 'schoolConfig',
  // Academic structure (read-only on devices): everything is kept in the shared config store.
  'academic.year': 'schoolConfig',
  'academic.term': 'schoolConfig',
  'academic.level': 'schoolConfig',
  'academic.grade': 'schoolConfig',
  'academic.classroom': 'schoolConfig',
  'academic.subject': 'schoolConfig',
  'academic.class': 'schoolConfig',
  'academic.section': 'schoolConfig',
  'academic.grade_subject': 'schoolConfig',
  'academic.class_subject': 'schoolConfig',
  'academic.teacher': 'schoolConfig',
});

export const DATA_STORES = [
  ...Object.keys(STORES),
  ...Object.keys(STORES_V2),
  ...Object.keys(STORES_V3),
  ...Object.keys(STORES_V4),
  ...Object.keys(STORES_V5),
  ...Object.keys(STORES_V6),
].filter((s) => !['meta', 'context', 'snapshots', 'outbox', 'conflicts'].includes(s));

export const schoolDbName = (schoolId, userId) => `sms::${schoolId}::${userId}`;

const open = new Map();

/** Opens (or returns the already-open) database for this school and user. */
export function openSchoolDb(schoolId, userId) {
  if (!schoolId || !userId) throw new Error('schoolId and userId are required');
  const name = schoolDbName(schoolId, userId);
  if (!open.has(name)) {
    const db = new Dexie(name);
    // Future versions add `.version(n).stores(...).upgrade(...)`; Dexie keeps existing rows,
    // including the outbox, across upgrades.
    db.version(1).stores(STORES);
    db.version(2).stores(STORES_V2);
    db.version(3).stores(STORES_V3);
    db.version(4).stores(STORES_V4);
    db.version(5).stores(STORES_V5);
    db.version(6).stores(STORES_V6);
    db.schoolId = schoolId;
    db.userId = userId;
    open.set(name, db);
  }
  return open.get(name);
}

/** Deletes the local database for this school and user (after the caller has confirmed). */
export async function deleteSchoolDb(schoolId, userId) {
  const name = schoolDbName(schoolId, userId);
  open.get(name)?.close();
  open.delete(name);
  await Dexie.delete(name);
}

export async function saveSnapshot(db, key, data) {
  await db.snapshots.put({ key, data, savedAt: Date.now() });
}

export async function readSnapshot(db, key) {
  return db.snapshots.get(key);
}
