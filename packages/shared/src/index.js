// Constants shared by backend and frontend. Keep this package free of runtime dependencies
// until a phase genuinely needs shared Zod schemas.

export * from './attendance.js';
export * from './timetable.js';
export * from './grading.js';

export const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  VERSION_CONFLICT: 'VERSION_CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  NO_ACTIVE_SCHOOL: 'NO_ACTIVE_SCHOOL',
  SCHOOL_SUSPENDED: 'SCHOOL_SUSPENDED',
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  INVALID_TOKEN: 'INVALID_TOKEN',
  CSRF_REJECTED: 'CSRF_REJECTED',
  DEVICE_REVOKED: 'DEVICE_REVOKED',
  DEVICE_NOT_REGISTERED: 'DEVICE_NOT_REGISTERED',
  CLIENT_TOO_OLD: 'CLIENT_TOO_OLD',
  RULE_VIOLATION: 'RULE_VIOLATION',
  ACADEMIC_YEAR_CLOSED: 'ACADEMIC_YEAR_CLOSED',
  POSSIBLE_DUPLICATE: 'POSSIBLE_DUPLICATE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

// Record synchronisation states (see docs/OFFLINE_ARCHITECTURE.md).
export const SYNC_STATES = Object.freeze({
  SAVED_LOCALLY: 'SAVED_LOCALLY',
  PENDING: 'PENDING',
  SYNCING: 'SYNCING',
  CONFIRMED: 'CONFIRMED',
  FAILED: 'FAILED',
  CONFLICTED: 'CONFLICTED',
  REJECTED: 'REJECTED',
});

/**
 * Per-operation push results (docs/SYNC_STRATEGY.md §3). APPLIED/DUPLICATE → CONFIRMED on the
 * device, CONFLICT → CONFLICTED, REJECTED → REJECTED, DEFERRED → retried later.
 */
export const SYNC_RESULTS = Object.freeze({
  APPLIED: 'APPLIED',
  DUPLICATE: 'DUPLICATE',
  CONFLICT: 'CONFLICT',
  REJECTED: 'REJECTED',
  DEFERRED: 'DEFERRED',
});

/** Sync protocol spoken by this build; the server refuses pushes from older clients. */
export const SYNC_PROTOCOL_VERSION = 1;

export const API_PREFIX = '/api/v1';

// Modules a school can switch on/off (plan entitlements are applied on top in the subscriptions module).
export const MODULE_KEYS = Object.freeze([
  'students',
  'teachers',
  'academics',
  'attendance',
  'timetable',
  'examinations',
  'finance',
  'parents',
  'library',
  'human_resources',
  'inventory',
  'transport',
  'communication',
  'reports',
  'ai_assistant',
  'local_server',
]);

// Enabled for a newly registered school; the rest are opt-in.
export const DEFAULT_ENABLED_MODULES = Object.freeze([
  'students',
  'teachers',
  'academics',
  'attendance',
  'timetable',
  'examinations',
  'finance',
  'parents',
  'reports',
]);

export const SCHOOL_STATUS = Object.freeze({
  PENDING_SETUP: 'PENDING_SETUP',
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
});

export const SUPPORTED_LANGUAGES = Object.freeze(['en', 'so', 'ar']);

export * from './permissions.js';
export * from './money.js';
