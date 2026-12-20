import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { SYNC_STATES } from '@sms/shared';

/** Labels for a record's or operation's sync state; never colour alone (StatusBadge has icons). */
export const RECORD_STATE_TEXT = {
  [SYNC_STATES.SAVED_LOCALLY]: ['warning', 'Saved on this device'],
  [SYNC_STATES.PENDING]: ['warning', 'Waiting to be sent'],
  [SYNC_STATES.SYNCING]: ['warning', 'Sending'],
  [SYNC_STATES.CONFIRMED]: ['success', 'Confirmed by server'],
  [SYNC_STATES.FAILED]: ['danger', 'Failed – will retry'],
  [SYNC_STATES.CONFLICTED]: ['danger', 'Conflict'],
  [SYNC_STATES.REJECTED]: ['danger', 'Rejected'],
};
export const stateBadge = (state) => RECORD_STATE_TEXT[state] ?? ['neutral', state];

export const when = (t) => (t ? new Date(t).toLocaleString() : 'Never');

export function Row({ label, children }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 py-2 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="text-end font-medium text-ink">{children}</dd>
    </div>
  );
}

/** Subscribes to a Dexie query; re-runs whenever the tables it reads change. */
export function useLive(query, deps, initial) {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    const sub = liveQuery(query).subscribe({ next: setValue, error: () => {} });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}

/** Plain-language names for entity types and operations shown to users. */
export const ENTITY_LABEL = {
  'test.note': 'Test note',
  'school.settings': 'School settings',
  'school.branch': 'Branch',
  'school.module': 'Module',
  student: 'Student',
  attendance: 'Attendance',
  'exam.mark': 'Exam mark',
  'payment.provisional': 'Payment',
  'announcement.request': 'Announcement',
  'library.circulation': 'Library loan or return',
  'inventory.movement': 'Stock received or issued',
};
export const OP_LABEL = {
  CREATE: 'New',
  UPDATE: 'Change to',
  ARCHIVE: 'Archive',
  DELETE: 'Delete',
};
export const CONFLICT_REASON = {
  VERSION_MISMATCH: 'Someone changed this record on the server after your copy was taken',
  ARCHIVED_ON_SERVER: 'The record was archived on the server',
  DIFFERENT_VALUE: 'A different value was already recorded',
  KEY_REUSED: 'The same reference was used for a different record',
};
