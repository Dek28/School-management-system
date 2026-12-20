// Server identity for the optional local school server.
//
// Each school server owns an Ed25519 key pair. The private key never leaves the server; the cloud
// stores only the public key. Every request to the cloud is signed over the method, address,
// time, a one-time nonce and a hash of the body, so a stolen request cannot be changed or replayed.
// Only the Node standard library is used.
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';

/** Versions both sides must agree on. Raise the minimum when an older server must update. */
export const RELAY_PROTOCOL_VERSION = 1;
export const SCHEMA_VERSION = 1;
export const MIN_SERVER_SCHEMA_VERSION = 1;

export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const NONCE_KEEP_MS = 15 * 60 * 1000;

export const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

/** One-time enrolment token. Only its hash is stored. */
export function newEnrolmentToken() {
  const token = `srv_${randomBytes(32).toString('base64url')}`;
  return { token, hash: sha256Hex(token) };
}

export function generateIdentity() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  };
}

/** Returns a public key object, or null when the text is not an Ed25519 public key. */
export function parsePublicKey(base64) {
  try {
    const key = createPublicKey({
      key: Buffer.from(base64, 'base64'),
      format: 'der',
      type: 'spki',
    });
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch {
    return null;
  }
}

/** What is signed. `body` is the JSON text of the request body ('' when there is none). */
export const canonical = ({ method, path, timestamp, nonce, body }) =>
  [method.toUpperCase(), path, String(timestamp), nonce, sha256Hex(body ?? '')].join('\n');

export function signRequest({
  privateKey,
  method,
  path,
  body = '',
  timestamp = Date.now(),
  nonce,
}) {
  const n = nonce ?? randomBytes(16).toString('base64url');
  const key = createPrivateKey({
    key: Buffer.from(privateKey, 'base64'),
    format: 'der',
    type: 'pkcs8',
  });
  const signature = sign(
    null,
    Buffer.from(canonical({ method, path, timestamp, nonce: n, body })),
    key,
  ).toString('base64');
  return { timestamp: String(timestamp), nonce: n, signature };
}

export function verifySignature({ publicKey, signature, ...parts }) {
  const key = typeof publicKey === 'string' ? parsePublicKey(publicKey) : publicKey;
  if (!key) return false;
  try {
    return verify(null, Buffer.from(canonical(parts)), key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}
