import { Router } from 'express';
import { API_PREFIX } from '@sms/shared';
import { validate } from '../../middleware/validate.js';
import { createRateLimiter } from '../../middleware/rateLimit.js';
import { createCsrfGuard } from '../../middleware/auth.js';
import { sendOk } from '../../utils/response.js';
import { auditContext } from '../audit/audit.service.js';
import {
  acceptInvitationSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  invitationLookupSchema,
  loginSchema,
  resetPasswordSchema,
  sessionIdParams,
  switchSchoolSchema,
} from './auth.validation.js';

export const REFRESH_COOKIE = 'sms_rt';

const meta = (req) => ({ ...auditContext(req), userAgent: req.get('user-agent') });
const auditMeta = (req) => auditContext(req);

/** /api/v1/auth */
export function createAuthRoutes({ env, authService, authenticate }) {
  const router = Router();
  const cookiePath = `${API_PREFIX}/auth`;
  const csrf = createCsrfGuard({ allowedOrigins: env.CORS_ORIGINS });
  // Brute-force protection per IP, in addition to the per-account lockout.
  const sensitiveLimiter = createRateLimiter({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.LOGIN_RATE_LIMIT_MAX,
  });

  const setRefreshCookie = (res, token, expiresAt) =>
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: 'strict',
      path: cookiePath,
      expires: expiresAt,
    });
  const clearRefreshCookie = (res) =>
    res.clearCookie(REFRESH_COOKIE, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: 'strict',
      path: cookiePath,
    });

  const handle = (fn) => async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      next(err);
    }
  };

  router.post(
    '/login',
    sensitiveLimiter,
    validate({ body: loginSchema }),
    handle(async (req, res) => {
      const result = await authService.login(req.validated.body, meta(req));
      setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
      sendOk(res, result.body);
    }),
  );

  router.post(
    '/refresh',
    csrf,
    handle(async (req, res) => {
      try {
        const result = await authService.refresh(req.cookies?.[REFRESH_COOKIE], auditMeta(req));
        setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
        sendOk(res, result.body);
      } catch (err) {
        if (err?.status === 401) clearRefreshCookie(res);
        throw err;
      }
    }),
  );

  router.post(
    '/logout',
    csrf,
    handle(async (req, res) => {
      await authService.logout({ rawRefreshToken: req.cookies?.[REFRESH_COOKIE] }, auditMeta(req));
      clearRefreshCookie(res);
      sendOk(res, { loggedOut: true });
    }),
  );

  router.post(
    '/password/forgot',
    sensitiveLimiter,
    validate({ body: forgotPasswordSchema }),
    handle(async (req, res) => {
      await authService.requestPasswordReset(req.validated.body.email, auditMeta(req));
      sendOk(
        res,
        { message: 'If an active account uses this e-mail, a reset link has been sent.' },
        { status: 202 },
      );
    }),
  );

  router.post(
    '/password/reset',
    sensitiveLimiter,
    validate({ body: resetPasswordSchema }),
    handle(async (req, res) => {
      await authService.resetPassword(req.validated.body, auditMeta(req));
      clearRefreshCookie(res);
      sendOk(res, { passwordReset: true });
    }),
  );

  router.post(
    '/invitations/lookup',
    sensitiveLimiter,
    validate({ body: invitationLookupSchema }),
    handle(async (req, res) => {
      sendOk(res, await authService.lookupInvitation(req.validated.body.token));
    }),
  );

  router.post(
    '/invitations/accept',
    sensitiveLimiter,
    validate({ body: acceptInvitationSchema }),
    handle(async (req, res) => {
      sendOk(res, await authService.acceptInvitation(req.validated.body, auditMeta(req)));
    }),
  );

  // ── Authenticated ──
  router.get(
    '/me',
    authenticate,
    handle(async (req, res) => sendOk(res, await authService.me(req.auth))),
  );

  router.post(
    '/switch-school',
    authenticate,
    validate({ body: switchSchoolSchema }),
    handle(async (req, res) => {
      sendOk(
        res,
        await authService.switchSchool(req.auth, req.validated.body.schoolId, auditMeta(req)),
      );
    }),
  );

  router.post(
    '/password/change',
    authenticate,
    validate({ body: changePasswordSchema }),
    handle(async (req, res) => {
      await authService.changePassword(req.auth, req.validated.body, auditMeta(req));
      sendOk(res, { passwordChanged: true });
    }),
  );

  router.get(
    '/sessions',
    authenticate,
    handle(async (req, res) => sendOk(res, await authService.listSessions(req.auth))),
  );

  router.delete(
    '/sessions/:id',
    authenticate,
    validate({ params: sessionIdParams }),
    handle(async (req, res) => {
      await authService.revokeSession(req.auth, req.validated.params.id, auditMeta(req));
      sendOk(res, { revoked: true });
    }),
  );

  return router;
}
