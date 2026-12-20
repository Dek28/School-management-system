export const CHANNELS = {
  SMS: 'SMS',
  EMAIL: 'E-mail',
  PHONE: 'Phone call',
  NONE: 'Do not contact',
};

/** Form fields of a guardian. When editing, an emptied field is cleared. */
export const guardianFields = (editing) => [
  { name: 'fullName', label: 'Full name', required: true, maxLength: 150 },
  { name: 'phone', label: 'Phone', nullable: editing, maxLength: 30 },
  { name: 'email', label: 'E-mail', nullable: editing, maxLength: 254 },
  { name: 'address', label: 'Address', nullable: editing, maxLength: 500 },
  { name: 'occupation', label: 'Occupation', nullable: editing, maxLength: 100 },
  {
    name: 'preferredChannel',
    label: 'Preferred contact',
    type: 'select',
    required: true,
    default: 'SMS',
    options: Object.entries(CHANNELS).map(([value, label]) => ({ value, label })),
  },
  { name: 'notifyAttendance', label: 'Attendance messages', type: 'checkbox', default: true },
  { name: 'notifyResults', label: 'Results messages', type: 'checkbox', default: true },
  { name: 'notifyFees', label: 'Fee messages', type: 'checkbox', default: true },
];
