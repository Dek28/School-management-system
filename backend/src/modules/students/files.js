import { createHash } from 'node:crypto';
import { ERROR_CODES } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

/** What a file really is, from its first bytes: the client's declared type is never trusted. */
export function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (
    buf.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buf.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

export const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const invalid = (message) => new ApiError(422, ERROR_CODES.VALIDATION_ERROR, message);

/** Validates an upload; returns what to store. */
export function checkUpload(buf, { photo }) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw invalid('Send the file as the request body');
  const limit = photo ? MAX_PHOTO_BYTES : MAX_DOCUMENT_BYTES;
  if (buf.length > limit) {
    throw invalid(`The file is larger than ${limit / 1024 / 1024} MB`);
  }
  const type = sniff(buf);
  if (!type || (photo && !IMAGE_TYPES.has(type))) {
    throw invalid(
      photo
        ? 'A photograph must be a JPEG, PNG or WebP image'
        : 'Use a PDF, JPEG, PNG or WebP file',
    );
  }
  return {
    contentType: type,
    sizeBytes: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
}

/** A name safe to store and to put in a download header. */
export function cleanFileName(name) {
  const base = [...String(name).split(/[\\/]/).pop()]
    .filter((ch) => ch.charCodeAt(0) >= 32 && !'"<>:*?|'.includes(ch))
    .join('')
    .trim();
  return (base || 'file').slice(0, 200);
}
