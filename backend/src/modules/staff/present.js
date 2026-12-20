const iso = (d) => d?.toISOString?.() ?? d ?? null;
const day = (d) => (d ? d.toISOString().slice(0, 10) : null);
const meta = (r) => ({
  version: r.version,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

export const fullName = (r) => [r.firstName, r.otherNames, r.lastName].filter(Boolean).join(' ');

/** List row: identity and employment only (no contact data). */
export const presentStaffItem = (r) => ({
  id: r.id,
  employeeNo: r.employeeNo,
  firstName: r.firstName,
  lastName: r.lastName,
  otherNames: r.otherNames ?? null,
  fullName: fullName(r),
  gender: r.gender,
  category: r.category,
  jobTitle: r.jobTitle ?? null,
  status: r.status,
  employmentDate: day(r.employmentDate),
  department: r.department ? { id: r.department.id, name: r.department.name } : null,
  hasAccount: Boolean(r.membershipId),
  archivedAt: iso(r.archivedAt),
  version: r.version,
});

export const presentStaff = (r) => ({
  ...presentStaffItem(r),
  dateOfBirth: day(r.dateOfBirth),
  specialization: r.specialization ?? null,
  departmentId: r.departmentId ?? null,
  statusChangedAt: iso(r.statusChangedAt),
  ...meta(r),
});

export const presentContact = (c) =>
  c
    ? {
        address: c.address ?? null,
        phone: c.phone ?? null,
        email: c.email ?? null,
        emergencyName: c.emergencyName ?? null,
        emergencyPhone: c.emergencyPhone ?? null,
        emergencyRelationship: c.emergencyRelationship ?? null,
      }
    : {
        address: null,
        phone: null,
        email: null,
        emergencyName: null,
        emergencyPhone: null,
        emergencyRelationship: null,
      };

export const presentQualification = (q) => ({
  id: q.id,
  title: q.title,
  institution: q.institution ?? null,
  yearAwarded: q.yearAwarded ?? null,
  ...meta(q),
});

export const presentEmployment = (e) => ({
  id: e.id,
  position: e.position,
  departmentId: e.departmentId ?? null,
  department: e.department?.name ?? null,
  contractType: e.contractType,
  startDate: day(e.startDate),
  endDate: day(e.endDate),
  note: e.note ?? null,
  ...meta(e),
});

export const presentFile = (f) => ({
  id: f.id,
  staffId: f.staffId,
  kind: f.kind,
  category: f.category,
  fileName: f.fileName,
  contentType: f.contentType,
  sizeBytes: f.sizeBytes,
  archivedAt: iso(f.archivedAt),
  createdAt: iso(f.createdAt),
});

export const presentDepartment = (d, staffCount) => ({
  id: d.id,
  code: d.code,
  name: d.name,
  archivedAt: iso(d.archivedAt),
  ...(staffCount !== undefined && { staffCount }),
  ...meta(d),
});
