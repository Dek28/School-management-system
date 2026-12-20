// How student records leave the server. The sync presenters carry identity only: addresses,
// phone numbers, guardians and files never travel to devices.
import { day } from '../academics/present.js';

const iso = (d) => d?.toISOString?.() ?? d ?? null;
const meta = (r) => ({
  version: r.version,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

export const fullName = (r) => [r.firstName, r.otherNames, r.lastName].filter(Boolean).join(' ');

export const presentStudentSync = (r) => ({
  id: r.id,
  admissionNo: r.admissionNo,
  firstName: r.firstName,
  lastName: r.lastName,
  otherNames: r.otherNames ?? null,
  fullName: fullName(r),
  gender: r.gender,
  status: r.status,
  source: r.source,
  duplicateOfId: r.duplicateOfId ?? null,
  archivedAt: iso(r.archivedAt),
  ...meta(r),
});

export const presentStudent = (r) => ({
  ...presentStudentSync(r),
  dateOfBirth: day(r.dateOfBirth),
  admissionDate: day(r.admissionDate),
  statusChangedAt: iso(r.statusChangedAt),
});

export const presentContact = (c) =>
  c
    ? {
        address: c.address ?? null,
        phone: c.phone ?? null,
        email: c.email ?? null,
        previousSchool: c.previousSchool ?? null,
        emergencyName: c.emergencyName ?? null,
        emergencyPhone: c.emergencyPhone ?? null,
        emergencyRelationship: c.emergencyRelationship ?? null,
      }
    : null;

export const presentEnrollment = (r) => ({
  id: r.id,
  studentId: r.studentId,
  academicYearId: r.academicYearId,
  classId: r.classId,
  sectionId: r.sectionId ?? null,
  entryType: r.entryType,
  startDate: day(r.startDate),
  endDate: day(r.endDate),
  outcome: r.outcome ?? null,
  note: r.note ?? null,
  previousEnrollmentId: r.previousEnrollmentId ?? null,
  ...meta(r),
});

export const presentGuardian = (g, link) => ({
  id: g.id,
  fullName: g.fullName,
  phone: g.phone ?? null,
  email: g.email ?? null,
  address: g.address ?? null,
  occupation: g.occupation ?? null,
  preferredChannel: g.preferredChannel,
  language: g.language ?? null,
  notifyAttendance: g.notifyAttendance,
  notifyResults: g.notifyResults,
  notifyFees: g.notifyFees,
  hasAccount: Boolean(g.membershipId),
  version: g.version,
  ...(link && {
    linkId: link.id,
    relationship: link.relationship,
    isPrimary: link.isPrimary,
    isEmergencyContact: link.isEmergencyContact,
    verified: Boolean(link.verifiedAt),
  }),
});

export const presentFile = (f) => ({
  id: f.id,
  studentId: f.studentId,
  kind: f.kind,
  category: f.category,
  fileName: f.fileName,
  contentType: f.contentType,
  sizeBytes: f.sizeBytes,
  archivedAt: iso(f.archivedAt),
  createdAt: iso(f.createdAt),
});
