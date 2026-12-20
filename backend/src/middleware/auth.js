import { ERROR_CODES, SCHOOL_STATUS } from '@sms/shared';
import { withTenant } from '../database/tenant.js';
import { blockedBy } from '../modules/subscriptions/entitlements.js';
import { ApiError } from '../utils/ApiError.js';
import { auditContext } from '../modules/audit/audit.service.js';

const forbidden = (message = 'You do not have permission to do this') =>
  new ApiError(403, ERROR_CODES.FORBIDDEN, message);

/**
 * Requires a valid `Authorization: Bearer <access token>`. Sets `req.auth` (identity, active school,
 * permissions — all re-read from the database) and `req.tenant(fn)`, which runs `fn(tx)` in a
 * transaction scoped to the session's active school. The school id NEVER comes from request input.
 */
export function createAuthenticate({ authService, prisma }) {
  return async (req, _res, next) => {
    try {
      const header = req.get('authorization') ?? '';
      const [scheme, token] = header.split(' ');
      if (scheme !== 'Bearer' || !token) {
        throw new ApiError(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required');
      }
      req.auth = await authService.authenticate(token);
      const blocked = blockedBy(req.auth.entitlement, req.method, req.originalUrl);
      if (blocked) throw new ApiError(403, ...blocked);
      req.audit = auditContext(req);
      req.tenant = (fn) => {
        if (!req.auth.schoolId) throw noSchool();
        return withTenant(prisma, req.auth.schoolId, fn, { userId: req.auth.userId });
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

const noSchool = () =>
  new ApiError(403, ERROR_CODES.NO_ACTIVE_SCHOOL, 'Choose a school before using this feature');

/** The session must have an active school whose membership and school are both active. */
export function requireSchool(req, _res, next) {
  if (!req.auth?.schoolId) return next(noSchool());
  if (req.auth.school?.status !== SCHOOL_STATUS.ACTIVE) {
    return next(new ApiError(403, ERROR_CODES.SCHOOL_SUSPENDED, 'This school is not active'));
  }
  return next();
}

/** Requires ALL listed school permissions in the active school. */
export function requirePermission(...codes) {
  const guard = (req, res, next) =>
    requireSchool(req, res, (err) => {
      if (err) return next(err);
      const missing = codes.filter((c) => !req.auth.permissions.has(c));
      return next(missing.length ? forbidden() : undefined);
    });
  guard.requires = codes.join(' + '); // read by scripts/generate-docs.js
  return guard;
}

/** Requires at least one of the listed permissions. */
export function requireAnyPermission(...codes) {
  const guard = (req, res, next) =>
    requireSchool(req, res, (err) => {
      if (err) return next(err);
      return next(codes.some((c) => req.auth.permissions.has(c)) ? undefined : forbidden());
    });
  guard.requires = codes.join(' or ');
  return guard;
}

/** Requires a platform permission (Platform Super Administrators only). Grants no school data. */
export function requirePlatformPermission(code) {
  const guard = (req, _res, next) =>
    next(req.auth?.platformPermissions?.has(code) ? undefined : forbidden());
  guard.requires = `platform: ${code}`;
  return guard;
}

/**
 * CSRF defence for the cookie-authenticated endpoints (refresh, logout). The cookie is
 * SameSite=Strict; in addition the request must carry a custom header (which a cross-site form
 * cannot send without a CORS pre-flight) and, when the browser sends an Origin, it must be allowed.
 */
export function createCsrfGuard({ allowedOrigins }) {
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (
      req.get('x-requested-with') !== 'XMLHttpRequest' ||
      (origin && !allowedOrigins.includes(origin))
    ) {
      return next(new ApiError(403, ERROR_CODES.CSRF_REJECTED, 'Request rejected'));
    }
    return next();
  };
}
