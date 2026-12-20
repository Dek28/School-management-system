import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  backupName,
  decryptFile,
  encryptFile,
  pgEnvFromUrl,
  pruneBackups,
} from '../src/modules/localserver/backup.js';
import {
  generateIdentity,
  parsePublicKey,
  signRequest,
  verifySignature,
} from '../src/modules/localserver/identity.js';

describe('server identity', () => {
  const keys = generateIdentity();
  const parts = { method: 'POST', path: '/api/v1/server-sync/push', body: '{"a":1}' };

  it('verifies only the exact request that was signed', () => {
    const s = signRequest({ privateKey: keys.privateKey, ...parts });
    const check = (over = {}) =>
      verifySignature({
        publicKey: keys.publicKey,
        signature: s.signature,
        ...parts,
        timestamp: s.timestamp,
        nonce: s.nonce,
        ...over,
      });
    expect(check()).toBe(true);
    expect(check({ body: '{"a":2}' })).toBe(false);
    expect(check({ path: '/api/v1/server-sync/other' })).toBe(false);
    expect(check({ method: 'GET' })).toBe(false);
    expect(check({ nonce: 'x'.repeat(20) })).toBe(false);
    expect(check({ publicKey: generateIdentity().publicKey })).toBe(false);
  });

  it('accepts only Ed25519 public keys', () => {
    expect(parsePublicKey(keys.publicKey)).not.toBeNull();
    expect(parsePublicKey('not a key')).toBeNull();
  });
});

describe('backup helpers', () => {
  it('names files by time and keeps only the newest ones', async () => {
    expect(backupName(new Date('2026-12-18T07:05:09Z'))).toBe('school-20261218-070509.dump');
    const dir = await mkdtemp(join(tmpdir(), 'bk-'));
    try {
      for (const d of ['01', '02', '03', '04']) {
        const f = `school-202612${d}-000000.dump`;
        await writeFile(join(dir, f), 'x');
        await writeFile(join(dir, `${f}.sha256`), 'x');
      }
      await writeFile(join(dir, 'notes.txt'), 'keep me');
      const removed = await pruneBackups(dir, 2);
      expect(removed).toEqual(['school-20261201-000000.dump', 'school-20261202-000000.dump']);
      expect((await readdir(dir)).sort()).toEqual([
        'notes.txt',
        'school-20261203-000000.dump',
        'school-20261203-000000.dump.sha256',
        'school-20261204-000000.dump',
        'school-20261204-000000.dump.sha256',
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('encrypts so that only the passphrase, and only an unchanged file, gives the data back', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bk-'));
    const pass = 'a long passphrase for tests only';
    try {
      const data = Buffer.from('student records '.repeat(20_000));
      await writeFile(join(dir, 'plain'), data);
      await encryptFile(join(dir, 'plain'), join(dir, 'enc'), pass);
      const enc = await readFile(join(dir, 'enc'));
      expect(enc.includes(Buffer.from('student records'))).toBe(false);
      await decryptFile(join(dir, 'enc'), join(dir, 'back'), pass);
      expect((await readFile(join(dir, 'back'))).equals(data)).toBe(true);
      await expect(decryptFile(join(dir, 'enc'), join(dir, 'x'), `${pass}!`)).rejects.toThrow(
        /wrong passphrase or damaged/,
      );
      enc[100] ^= 1;
      await writeFile(join(dir, 'bad'), enc);
      await expect(decryptFile(join(dir, 'bad'), join(dir, 'y'), pass)).rejects.toThrow(/damaged/);
      expect(await readdir(dir)).not.toContain('y');
      await expect(encryptFile(join(dir, 'plain'), join(dir, 'z'), 'short')).rejects.toThrow(/20/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps the password out of the command line', () => {
    expect(pgEnvFromUrl('postgresql://own%40er:p%40ss@db.local:5433/sms')).toEqual({
      PGHOST: 'db.local',
      PGPORT: '5433',
      PGUSER: 'own@er',
      PGPASSWORD: 'p@ss',
      PGDATABASE: 'sms',
    });
    expect(() => pgEnvFromUrl('http://x/y')).toThrow();
  });
});
