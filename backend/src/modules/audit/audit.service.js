// Audit trail writers. School events go to `audit_logs` (RLS; written in the SAME transaction as
// the change, so a change and its audit record commit or fail together). Platform events go to
// `platform_audit_logs`. Both tables are append-only (no UPDATE/DELETE grant, plus a trigger).

const SENSITIVE_KEY = /pass(word)?|secret|token|hash|authorization|cookie|otp|pin/i;
const MAX_DEPTH = 6;

/** Deep-copies a value, replacing anything under a sensitive-looking key with "[REDACTED]". */
export function redact(value, depth = 0) {
  if (value === null || value === undefined) return value ?? null;
  if (depth > MAX_DEPTH) return '[TRUNCATED]';
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key) ? '[REDACTED]' : redact(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'bigint') return value.toString();
  return value;
}

/** Request facts recorded with every audit entry. */
export function auditContext(req) {
  return {
    userId: req.auth?.userId ?? null,
    requestId: req.id ?? null,
    ip: req.ip ? String(req.ip).slice(0, 64) : null,
  };
}

// Prisma stores an omitted Json field as SQL NULL; a JS null would need Prisma.JsonNull.
const json = (v) => (v === undefined || v === null ? undefined : redact(v));

function row({ action, entityType, entityId, before, after, metadata, userId, requestId, ip }) {
  return {
    action,
    entityType: entityType ?? null,
    entityId: entityId === undefined || entityId === null ? null : String(entityId),
    before: json(before),
    after: json(after),
    metadata: json(metadata),
    userId: userId ?? null,
    requestId: requestId ?? null,
    ip: ip ?? null,
  };
}

/** `tx` must be a withTenant() transaction for `schoolId`; RLS rejects any other school. */
export function auditSchool(tx, schoolId, entry) {
  return tx.auditLog.create({ data: { schoolId, ...row(entry) }, select: { id: true } });
}

/** `db` may be the Prisma client or any transaction. */
export function auditPlatform(db, entry) {
  return db.platformAuditLog.create({
    data: { schoolId: entry.schoolId ?? null, ...row(entry) },
    select: { id: true },
  });
}
