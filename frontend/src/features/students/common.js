import { api } from '../../services/apiClient.js';

export { fmtDay } from '../academics/common.js';

export const STATUS_BADGE = {
  ACTIVE: { tone: 'success', label: 'Active' },
  WITHDRAWN: { tone: 'warning', label: 'Withdrawn' },
  TRANSFERRED: { tone: 'neutral', label: 'Transferred out' },
  GRADUATED: { tone: 'neutral', label: 'Graduated' },
};

export const GENDER_LABEL = { FEMALE: 'Female', MALE: 'Male', OTHER: 'Other' };

export const ENTRY_LABEL = {
  NEW: 'New admission',
  PROMOTION: 'Promoted',
  REPETITION: 'Repeating',
  CLASS_TRANSFER: 'Class transfer',
  TRANSFER_IN: 'Transferred in',
};

export const OUTCOME_LABEL = {
  PROMOTED: 'Promoted',
  REPEATED: 'Repeated the grade',
  CLASS_TRANSFER: 'Moved to another class',
  TRANSFERRED_OUT: 'Transferred out',
  WITHDRAWN: 'Withdrawn',
  GRADUATED: 'Graduated',
};

export const FILE_CATEGORY_LABEL = {
  BIRTH_CERTIFICATE: 'Birth certificate',
  PREVIOUS_REPORT: 'Previous school report',
  TRANSFER_LETTER: 'Transfer letter',
  MEDICAL: 'Medical record',
  OTHER: 'Other',
};

export const RELATIONSHIPS = ['Mother', 'Father', 'Guardian', 'Grandparent', 'Sibling', 'Other'];

export const fullNameOf = (s) =>
  s.fullName ?? [s.firstName, s.otherNames, s.lastName].filter(Boolean).join(' ');

export const post = (path, body) => api(`/students${path}`, { method: 'POST', body });
export const patch = (path, body) => api(`/students${path}`, { method: 'PATCH', body });
export const put = (path, body) => api(`/students${path}`, { method: 'PUT', body });
export const del = (path) => api(`/students${path}`, { method: 'DELETE' });

/** Query string without the empty values. */
export function qs(params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Turns the flat registration form into the nested request the server expects. */
export function registrationBody(v, { enrollment } = {}) {
  const contact = Object.fromEntries(
    [
      'address',
      'phone',
      'email',
      'previousSchool',
      'emergencyName',
      'emergencyPhone',
      'emergencyRelationship',
    ]
      .filter((k) => v[k])
      .map((k) => [k, v[k]]),
  );
  return {
    firstName: v.firstName,
    lastName: v.lastName,
    ...(v.otherNames && { otherNames: v.otherNames }),
    dateOfBirth: v.dateOfBirth,
    gender: v.gender,
    ...(v.admissionDate && { admissionDate: v.admissionDate }),
    ...(Object.keys(contact).length && { contact }),
    ...(v.guardianName && {
      guardian: {
        fullName: v.guardianName,
        relationship: v.guardianRelationship || 'Guardian',
        ...(v.guardianPhone && { phone: v.guardianPhone }),
      },
    }),
    ...(enrollment && { enrollment }),
  };
}
