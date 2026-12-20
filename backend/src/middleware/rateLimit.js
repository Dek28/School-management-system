import rateLimit from 'express-rate-limit';
import { ERROR_CODES } from '@sms/shared';
import { sendError } from '../utils/response.js';

/** In-memory per-IP limiter (single instance; several instances would need a shared store). */
export function createRateLimiter({ windowMs, max }) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) =>
      sendError(res, 429, ERROR_CODES.RATE_LIMITED, 'Too many requests, please try again later'),
  });
}
