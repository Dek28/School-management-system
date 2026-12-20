import { ERROR_CODES } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';

/**
 * Pull cursor: the (txid, seq) position of the last change_log row a device has received
 * (docs/SYNC_STRATEGY.md §4). Opaque to clients (base64url), validated strictly on the way in.
 */
export const START = Object.freeze({ txid: '0', seq: '0' });
const DIGITS = /^\d{1,20}$/;

export function encodeCursor({ txid, seq }) {
  return Buffer.from(`${txid}.${seq}`, 'utf8').toString('base64url');
}

export function decodeCursor(value) {
  if (value === undefined || value === null || value === '') return START;
  const raw = Buffer.from(String(value), 'base64url').toString('utf8');
  const [txid, seq, extra] = raw.split('.');
  if (extra !== undefined || !DIGITS.test(txid ?? '') || !DIGITS.test(seq ?? '')) {
    throw new ApiError(422, ERROR_CODES.VALIDATION_ERROR, 'Invalid sync cursor');
  }
  return { txid, seq };
}

/**
 * Changes after `cursor` from transactions that have finished for everyone. A transaction still
 * running has txid >= the snapshot's xmin, so it is skipped now and returned by a later pull:
 * no committed change can be passed over, whatever the commit order.
 */
export function changesAfter(tx, schoolId, cursor, limit) {
  return tx.$queryRaw`
    SELECT seq::text AS seq, txid::text AS txid, entity_type AS "entityType",
           entity_id::text AS "entityId", op, version
      FROM change_log
     WHERE school_id = ${schoolId}::uuid
       AND txid < pg_snapshot_xmin(pg_current_snapshot())
       AND (txid, seq) > (${cursor.txid}::xid8, ${cursor.seq}::bigint)
     ORDER BY txid, seq
     LIMIT ${limit}`;
}

/** The newest position a pull could reach right now (used to start a bootstrap). */
export async function currentPosition(tx, schoolId) {
  const [row] = await tx.$queryRaw`
    SELECT txid::text AS txid, seq::text AS seq
      FROM change_log
     WHERE school_id = ${schoolId}::uuid
       AND txid < pg_snapshot_xmin(pg_current_snapshot())
     ORDER BY txid DESC, seq DESC
     LIMIT 1`;
  return row ?? START;
}
