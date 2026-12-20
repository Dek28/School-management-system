import { useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { createRepository } from '../../offline/repository.js';
import { isUnreachable } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';
import { GENDER_LABEL, RELATIONSHIPS, post, registrationBody } from './common.js';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Registers a student. Online the server issues the admission number at once; without a
 * connection (or when the server cannot be reached) the registration is saved on this device and
 * sent later, and the number is issued then.
 */
export function RegisterDialog({ open, onClose, onDone, classes = [], year, canEnroll }) {
  const { me } = useAuth();
  const { db, profile } = useOffline();
  const [duplicate, setDuplicate] = useState(false);
  const offlineSession = Boolean(me?.offlineSession);

  const repo = useMemo(
    () =>
      db && profile
        ? createRepository(db, {
            table: 'students',
            entityType: 'student',
            deviceId: profile.deviceId,
          })
        : null,
    [db, profile],
  );

  const fields = [
    { name: 'firstName', label: 'First name', required: true, maxLength: 100 },
    { name: 'otherNames', label: 'Other names', maxLength: 100 },
    { name: 'lastName', label: 'Last name', required: true, maxLength: 100 },
    { name: 'dateOfBirth', label: 'Date of birth', type: 'date', required: true },
    {
      name: 'gender',
      label: 'Gender',
      type: 'select',
      required: true,
      emptyLabel: 'Choose…',
      options: Object.entries(GENDER_LABEL).map(([value, label]) => ({ value, label })),
    },
    { name: 'admissionDate', label: 'Admission date', type: 'date', default: today() },
    ...(canEnroll && !offlineSession && classes.length
      ? [
          {
            name: 'classId',
            label: `Class${year ? ` (${year.name})` : ''}`,
            type: 'select',
            emptyLabel: 'Place in a class later',
            options: classes.map((c) => ({ value: c.id, label: c.label })),
          },
        ]
      : []),
    { name: 'address', label: 'Address', maxLength: 500 },
    { name: 'phone', label: 'Phone', maxLength: 30 },
    { name: 'previousSchool', label: 'Previous school', maxLength: 200 },
    { name: 'guardianName', label: 'Guardian name', maxLength: 150 },
    { name: 'guardianPhone', label: 'Guardian phone', maxLength: 30 },
    {
      name: 'guardianRelationship',
      label: 'Guardian relationship',
      type: 'select',
      emptyLabel: 'Guardian',
      options: RELATIONSHIPS.map((r) => ({ value: r, label: r })),
    },
    { name: 'emergencyName', label: 'Emergency contact', maxLength: 150 },
    { name: 'emergencyPhone', label: 'Emergency phone', maxLength: 30 },
    ...(duplicate
      ? [
          {
            name: 'confirmDuplicate',
            label: 'Register anyway',
            type: 'checkbox',
            hint: 'A student with the same name and date of birth exists. Tick only if this is a different person.',
          },
        ]
      : []),
  ];

  async function saveLocally(body) {
    if (!repo)
      throw new Error('This device is not set up for offline work yet. Connect and try again.');
    await repo.create({ ...body, status: 'ACTIVE', source: 'OFFLINE' });
    onDone(
      'Saved on this device. It will be registered when you reconnect; the admission number is issued then.',
    );
  }

  async function submit(v) {
    const { classId, confirmDuplicate, ...rest } = v;
    const enrollment = classId && year ? { academicYearId: year.id, classId } : undefined;
    if (offlineSession) {
      await saveLocally(registrationBody(rest));
      return;
    }
    try {
      const res = await post('/', {
        ...registrationBody(rest, { enrollment }),
        ...(confirmDuplicate && { confirmDuplicate: true }),
      });
      onDone(
        `Registered ${res.data.firstName} ${res.data.lastName} – admission number ${res.data.admissionNo}.`,
      );
    } catch (err) {
      if (err.code === 'POSSIBLE_DUPLICATE') setDuplicate(true);
      if (isUnreachable(err) && !err.status) {
        await saveLocally(registrationBody(rest));
        return;
      }
      throw err;
    }
  }

  return (
    <EntityDialog
      open={open}
      title="Register student"
      description="Only what the school needs. The admission number is issued by the system."
      fields={fields}
      submitLabel="Register"
      onClose={() => {
        setDuplicate(false);
        onClose();
      }}
      onSubmit={submit}
    />
  );
}
