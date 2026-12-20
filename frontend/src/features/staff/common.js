export const CATEGORY_LABEL = {
  TEACHER: 'Teacher',
  ACADEMIC: 'Academic staff',
  ADMINISTRATIVE: 'Administrative staff',
  FINANCE: 'Finance staff',
  SUPPORT: 'Support staff',
};

export const STAFF_STATUS = {
  ACTIVE: { tone: 'success', label: 'Active' },
  ON_LEAVE: { tone: 'warning', label: 'On leave' },
  SUSPENDED: { tone: 'danger', label: 'Suspended' },
  RESIGNED: { tone: 'neutral', label: 'Resigned' },
  TERMINATED: { tone: 'neutral', label: 'Terminated' },
  RETIRED: { tone: 'neutral', label: 'Retired' },
};
export const LEFT = ['RESIGNED', 'TERMINATED', 'RETIRED'];

export const CONTRACT_LABEL = {
  PERMANENT: 'Permanent',
  CONTRACT: 'Contract',
  PART_TIME: 'Part time',
  VOLUNTEER: 'Volunteer',
};

export const FILE_LABEL = {
  CONTRACT: 'Contract',
  CERTIFICATE: 'Certificate',
  IDENTITY: 'Identity document',
  CV: 'CV',
  OTHER: 'Other',
};

export const options = (map) =>
  Object.entries(map).map(([value, v]) => ({ value, label: v.label ?? v }));
