import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';

const AUDIENCE = 'sms-web';

/** 256-bit random opaque token (URL-safe). Only its SHA-256 hash is ever stored. */
export function generateOpaqueToken() {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

/** Short-lived access token. Claims: sub = user id, sid = session id. Authorisation is re-checked per request. */
export function signAccessToken(env, { userId, sessionId }) {
  return jwt.sign({ sid: sessionId }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: userId,
    issuer: env.JWT_ISSUER,
    audience: AUDIENCE,
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
  });
}

/** Returns the verified payload, or throws jsonwebtoken's TokenExpiredError / JsonWebTokenError. */
export function verifyAccessToken(env, token) {
  return jwt.verify(token, env.JWT_ACCESS_SECRET, {
    algorithms: ['HS256'],
    issuer: env.JWT_ISSUER,
    audience: AUDIENCE,
  });
}
