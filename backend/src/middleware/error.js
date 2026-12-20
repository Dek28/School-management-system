import { ZodError } from 'zod';
import { ERROR_CODES } from '@sms/shared';
import { ApiError } from '../utils/ApiError.js';
import { sendError } from '../utils/response.js';

export function notFoundHandler(req, _res, next) {
  next(ApiError.notFound(`Route ${req.method} ${req.path} not found`));
}

/** Single place that turns any thrown error into the standard error envelope. */
export function createErrorHandler({ logger, isProduction }) {
  // Express identifies error middleware by its four-argument signature, so `_next` must stay.
  return (err, req, res, _next) => {
    if (res.headersSent) return;

    if (err instanceof ZodError) {
      const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      return sendError(res, 422, ERROR_CODES.VALIDATION_ERROR, 'Validation failed', details);
    }
    if (err instanceof ApiError) {
      return sendError(res, err.status, err.code, err.message, err.details);
    }
    // Raised by the database triggers that hold a school to its plan.
    const limit = /PLAN_LIMIT:(students|users|storage)/.exec(String(err?.message ?? ''))?.[1];
    if (limit) {
      const what = { students: 'students', users: 'users', storage: 'file storage' }[limit];
      return sendError(res, 403, 'PLAN_LIMIT_REACHED', `The plan’s limit for ${what} is reached`);
    }
    // Prisma known request errors: report the conflict, never the SQL or constraint internals.
    if (err?.code === 'P2002') {
      return sendError(res, 409, ERROR_CODES.CONFLICT, 'A record with these values already exists');
    }
    if (err?.code === 'P2003') {
      return sendError(
        res,
        409,
        ERROR_CODES.CONFLICT,
        'A related record does not exist or is still in use',
      );
    }
    if (err?.code === 'P2025') {
      return sendError(res, 404, ERROR_CODES.NOT_FOUND, 'Resource not found');
    }
    if (err?.type === 'entity.parse.failed') {
      return sendError(res, 400, ERROR_CODES.VALIDATION_ERROR, 'Malformed JSON body');
    }
    if (err?.type === 'entity.too.large') {
      return sendError(res, 413, ERROR_CODES.VALIDATION_ERROR, 'Request body too large');
    }

    logger.error({ err, requestId: req.id }, 'Unhandled error');
    const message = isProduction ? 'Internal server error' : String(err?.message ?? err);
    return sendError(res, 500, ERROR_CODES.INTERNAL_ERROR, message);
  };
}
