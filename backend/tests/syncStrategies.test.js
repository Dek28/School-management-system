import { describe, it, expect } from 'vitest';
import { DECISION, ENTITY_STRATEGIES, STRATEGIES, decide } from '../src/modules/sync/strategies.js';
import { decodeCursor, encodeCursor, START } from '../src/modules/sync/cursor.js';

const op = (opType, baseVersion = null) => ({ opType, baseVersion });
const rec = (version, archivedAt = null) => ({ version, archivedAt });

describe('conflict strategies', () => {
  it('VERSION_REVIEW: applies only on the expected version, otherwise asks for review', () => {
    const s = STRATEGIES.VERSION_REVIEW;
    expect(decide(s, { op: op('CREATE') }).kind).toBe(DECISION.APPLY);
    expect(decide(s, { op: op('CREATE'), current: rec(1) }).code).toBe('ALREADY_EXISTS');
    expect(decide(s, { op: op('UPDATE', 3), current: rec(3) }).kind).toBe(DECISION.APPLY);
    expect(decide(s, { op: op('UPDATE', 2), current: rec(3) })).toEqual({
      kind: DECISION.CONFLICT,
      reason: 'VERSION_MISMATCH',
    });
    expect(decide(s, { op: op('UPDATE', 3), current: rec(3, 'x') }).reason).toBe(
      'ARCHIVED_ON_SERVER',
    );
    expect(decide(s, { op: op('ARCHIVE', 1), current: rec(4, 'x') }).kind).toBe(
      DECISION.ALREADY_DONE,
    );
    expect(decide(s, { op: op('UPDATE', 1) }).code).toBe('NOT_FOUND');
  });

  it('UNIQUE_KEY (attendance): same value is idempotent, a different value is a conflict', () => {
    const s = STRATEGIES.UNIQUE_KEY;
    expect(decide(s, { op: op('CREATE') }).kind).toBe(DECISION.APPLY);
    expect(decide(s, { op: op('CREATE'), byKey: rec(1), sameValue: true }).kind).toBe(
      DECISION.ALREADY_DONE,
    );
    expect(decide(s, { op: op('CREATE'), byKey: rec(1), sameValue: false }).reason).toBe(
      'DIFFERENT_VALUE',
    );
    expect(decide(s, { op: op('UPDATE', 1), current: rec(2) }).kind).toBe(DECISION.CONFLICT);
  });

  it('APPEND_ONLY (payments): never changed, duplicates detected, reused keys reviewed', () => {
    const s = STRATEGIES.APPEND_ONLY;
    expect(decide(s, { op: op('CREATE') }).kind).toBe(DECISION.APPLY);
    expect(decide(s, { op: op('CREATE'), byKey: rec(1), sameValue: true }).kind).toBe(
      DECISION.ALREADY_DONE,
    );
    expect(decide(s, { op: op('CREATE'), byKey: rec(1), sameValue: false }).reason).toBe(
      'KEY_REUSED',
    );
    for (const t of ['UPDATE', 'ARCHIVE', 'DELETE']) {
      expect(decide(s, { op: op(t, 1), current: rec(1) }).code).toBe('IMMUTABLE');
    }
  });

  it('LATEST_AUTHORIZED (announcements) applies the latest update; SERVER_AUTHORITATIVE refuses writes', () => {
    expect(
      decide(STRATEGIES.LATEST_AUTHORIZED, { op: op('UPDATE', 1), current: rec(5) }).kind,
    ).toBe(DECISION.APPLY);
    expect(decide(STRATEGIES.SERVER_AUTHORITATIVE, { op: op('UPDATE', 1) }).code).toBe('READ_ONLY');
  });

  it('never uses latest-write-wins for marks or money, and keeps permissions server-side', () => {
    expect(ENTITY_STRATEGIES['exam.mark']).toBe(STRATEGIES.VERSION_REVIEW);
    expect(ENTITY_STRATEGIES['payment.provisional']).toBe(STRATEGIES.APPEND_ONLY);
    expect(ENTITY_STRATEGIES.attendance).toBe(STRATEGIES.UNIQUE_KEY);
    expect(ENTITY_STRATEGIES.student).toBe(STRATEGIES.VERSION_REVIEW);
    expect(ENTITY_STRATEGIES.announcement).toBe(STRATEGIES.LATEST_AUTHORIZED);
    expect(ENTITY_STRATEGIES.user).toBe(STRATEGIES.SERVER_AUTHORITATIVE);
    expect(ENTITY_STRATEGIES.role).toBe(STRATEGIES.SERVER_AUTHORITATIVE);
  });
});

describe('pull cursor', () => {
  it('round-trips and rejects anything malformed', () => {
    const c = { txid: '12345', seq: '678' };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(decodeCursor(undefined)).toEqual(START);
    for (const bad of [
      'x',
      Buffer.from('1.2.3').toString('base64url'),
      Buffer.from('1;--.2').toString('base64url'),
    ]) {
      expect(() => decodeCursor(bad)).toThrow(/cursor/);
    }
  });
});
