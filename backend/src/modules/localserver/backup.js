// Backup helpers: file naming, checksums, encryption and keeping only recent copies.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, readdir, rm, stat } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';

const NAME = /^school-(\d{8}-\d{6})\.dump(\.enc)?$/;

// Encrypted file: "SMSB1" | salt (16) | iv (12) | AES-256-GCM ciphertext | tag (16).
const MAGIC = Buffer.from('SMSB1');
const HEADER = MAGIC.length + 16 + 12;
const TAG = 16;

function keyFrom(passphrase, salt) {
  if (!passphrase || passphrase.length < 20) {
    throw new Error('The backup passphrase must be at least 20 characters');
  }
  return scryptSync(passphrase, salt, 32);
}

export async function encryptFile(source, target, passphrase) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(passphrase, salt), iv);
  let started = false;
  const frame = new Transform({
    transform(chunk, _enc, cb) {
      if (!started) this.push(Buffer.concat([MAGIC, salt, iv]));
      started = true;
      cb(null, chunk);
    },
    flush(cb) {
      cb(null, cipher.getAuthTag());
    },
  });
  await pipeline(
    createReadStream(source),
    cipher,
    frame,
    createWriteStream(target, { mode: 0o600 }),
  );
}

/** Decrypts; a wrong passphrase or any changed byte fails, and the partial output is removed. */
export async function decryptFile(source, target, passphrase) {
  const { size } = await stat(source);
  if (size <= HEADER + TAG) throw new Error('Not an encrypted backup');
  const header = Buffer.alloc(HEADER);
  const tag = Buffer.alloc(TAG);
  const handle = await open(source, 'r');
  try {
    await handle.read(header, 0, HEADER, 0);
    await handle.read(tag, 0, TAG, size - TAG);
  } finally {
    await handle.close();
  }
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not an encrypted backup');
  const salt = header.subarray(MAGIC.length, MAGIC.length + 16);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    keyFrom(passphrase, salt),
    header.subarray(MAGIC.length + 16),
  );
  decipher.setAuthTag(tag);
  try {
    await pipeline(
      createReadStream(source, { start: HEADER, end: size - TAG - 1 }),
      decipher,
      createWriteStream(target, { mode: 0o600 }),
    );
  } catch {
    await rm(target, { force: true });
    throw new Error('The backup could not be decrypted: wrong passphrase or damaged file');
  }
}

export const backupName = (date = new Date()) =>
  `school-${date.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')}.dump`;

export function sha256File(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (d) => hash.update(d))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject);
  });
}

/** Database settings for the child process, so the password never appears in its arguments. */
export function pgEnvFromUrl(url) {
  const u = new URL(url);
  if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error('Not a PostgreSQL address');
  return {
    PGHOST: u.hostname,
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
  };
}

/** Deletes all but the newest `keep` backups (and their checksum files). Returns what it removed. */
export async function pruneBackups(dir, keep) {
  const files = (await readdir(dir)).filter((f) => NAME.test(f)).sort();
  const old = files.slice(0, Math.max(0, files.length - keep));
  for (const f of old) {
    await rm(join(dir, f));
    await rm(join(dir, `${f}.sha256`), { force: true });
  }
  return old;
}
