import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { syncPermissionCatalog, syncSystemRoles } from '../../src/modules/roles/rbac.js';
import { auditSchool } from '../../src/modules/audit/audit.service.js';
import { withTenant, withUserContext } from '../../src/database/tenant.js';
import { nextNumber } from '../../src/database/numberSequence.js';
import { createSchoolService } from '../../src/modules/schools/school.service.js';
import { appClient, hasTestDb, ownerClient, schoolInput, truncateAll } from './helpers.js';

// Database-level tenant isolation, run against a REAL PostgreSQL test database as the restricted
// application role (sms_app). The owner client is used only to arrange data and to inspect results.
describe.skipIf(!hasTestDb)('tenant isolation in the database', () => {
  let app;
  let owner;
  let service;
  let A;
  let B;
  const mainBranch = (school) => school.branches.find((b) => b.isMain);

  beforeAll(() => {
    app = appClient();
    owner = ownerClient();
    service = createSchoolService({ prisma: app });
  });

  beforeEach(async () => {
    await truncateAll(owner);
    A = await service.registerSchool(schoolInput());
    B = await service.registerSchool(schoolInput());
    // System roles (roles, role_permissions), an assignment and an audit row per school.
    await syncPermissionCatalog(app);
    for (const school of [A, B]) {
      await withTenant(app, school.id, async (tx) => {
        const ids = await syncSystemRoles(tx, school.id);
        const m = await tx.schoolMembership.findFirst({ where: { schoolId: school.id } });
        await tx.userRole.create({
          data: { schoolId: school.id, membershipId: m.id, roleId: ids.SCHOOL_ADMIN },
        });
        await auditSchool(tx, school.id, { action: 'test.seeded' });
      });
    }
  });

  afterAll(async () => {
    await app?.$disconnect();
    await owner?.$disconnect();
  });

  describe('application role', () => {
    it('is not a superuser and cannot bypass RLS', async () => {
      const [role] = await app.$queryRaw`
        SELECT rolsuper, rolbypassrls, rolcreatedb FROM pg_roles WHERE rolname = current_user`;
      expect(role).toEqual({ rolsuper: false, rolbypassrls: false, rolcreatedb: false });
    });

    it('cannot disable RLS or alter tables', async () => {
      await expect(
        app.$executeRawUnsafe('ALTER TABLE school_branches DISABLE ROW LEVEL SECURITY'),
      ).rejects.toThrow(/must be owner/i);
      await expect(
        app.$executeRawUnsafe('DROP POLICY tenant_isolation ON school_branches'),
      ).rejects.toThrow(/must be owner/i);
    });

    it('cannot read the migration history or rewrite the change log', async () => {
      await expect(app.$queryRawUnsafe('SELECT * FROM _prisma_migrations')).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        withTenant(app, A.id, (tx) => tx.$executeRawUnsafe('DELETE FROM change_log')),
      ).rejects.toThrow(/permission denied/i);
    });
  });

  describe('Row-Level Security', () => {
    const tables = [
      'school_settings',
      'school_branding',
      'school_branches',
      'school_memberships',
      'school_modules',
      'change_log',
      'roles',
      'role_permissions',
      'user_roles',
      'audit_logs',
    ];

    it.each(tables)('shows no %s rows without a tenant context (fails closed)', async (table) => {
      const [{ count }] = await app.$queryRawUnsafe(`SELECT count(*)::int AS count FROM ${table}`);
      expect(count).toBe(0);
    });

    it.each(tables)('shows only the current school rows of %s', async (table) => {
      const rows = await withTenant(app, A.id, (tx) =>
        tx.$queryRawUnsafe(`SELECT DISTINCT school_id::text AS school_id FROM ${table}`),
      );
      expect(rows).toEqual([{ school_id: A.id }]);
    });

    it('does not let school A read school B rows even by id', async () => {
      const found = await withTenant(app, A.id, (tx) =>
        tx.schoolBranch.findUnique({ where: { id: mainBranch(B).id } }),
      );
      expect(found).toBeNull();
    });

    it('rejects inserting a row for another school', async () => {
      await expect(
        withTenant(app, A.id, (tx) =>
          tx.schoolBranch.create({ data: { schoolId: B.id, code: 'EVIL', name: 'Injected' } }),
        ),
      ).rejects.toThrow(/row-level security/i);
      expect(await owner.schoolBranch.count({ where: { code: 'EVIL' } })).toBe(0);
    });

    it('cannot update or delete another school rows', async () => {
      const bBranch = mainBranch(B);
      const result = await withTenant(app, A.id, async (tx) => ({
        updated: (
          await tx.schoolBranch.updateMany({ where: { id: bBranch.id }, data: { name: 'Hacked' } })
        ).count,
        deleted: (await tx.schoolBranding.deleteMany({ where: { schoolId: B.id } })).count,
      }));
      expect(result).toEqual({ updated: 0, deleted: 0 });
      const after = await owner.schoolBranch.findUnique({ where: { id: bBranch.id } });
      expect(after.name).toBe(bBranch.name);
      expect(await owner.schoolBranding.count({ where: { schoolId: B.id } })).toBe(1);
    });

    it('cannot move a row to another school', async () => {
      await expect(
        withTenant(app, A.id, (tx) =>
          tx.schoolBranch.update({ where: { id: mainBranch(A).id }, data: { schoolId: B.id } }),
        ),
      ).rejects.toThrow();
      // Even the owner (who bypasses RLS) is stopped by the immutability trigger.
      await expect(
        owner.schoolBranch.update({ where: { id: mainBranch(A).id }, data: { schoolId: B.id } }),
      ).rejects.toThrow(/school_id cannot be changed/);
    });

    it('does not leak the tenant setting to the next use of a pooled connection', async () => {
      const single = new PrismaClient({
        datasources: { db: { url: `${process.env.TEST_DATABASE_URL}&connection_limit=1` } },
      });
      try {
        await withTenant(single, A.id, (tx) => tx.schoolBranch.count());
        const [{ setting }] = await single.$queryRaw`
          SELECT current_setting('app.current_school_id', true) AS setting`;
        expect(setting ?? '').toBe('');
        expect(await single.schoolBranch.count()).toBe(0);
      } finally {
        await single.$disconnect();
      }
    });

    it('lets a user read only their own memberships across schools before choosing one', async () => {
      const shared = { email: 'shared.admin@example.test', fullName: 'Shared Admin' };
      const inA = await service.assignAdministrator(A.id, shared);
      await service.assignAdministrator(B.id, shared);
      const rows = await withUserContext(app, inA.user.id, (tx) =>
        tx.schoolMembership.findMany({ select: { schoolId: true, userId: true } }),
      );
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.userId === inA.user.id)).toBe(true);
      expect(new Set(rows.map((r) => r.schoolId))).toEqual(new Set([A.id, B.id]));
      // …but a user context alone exposes nothing else.
      const branches = await withUserContext(app, inA.user.id, (tx) => tx.schoolBranch.count());
      expect(branches).toBe(0);
    });
  });

  describe('composite foreign keys (enforced even for the owner, who bypasses RLS)', () => {
    async function insertMembership(schoolId, branchId) {
      const user = await owner.user.create({
        data: {
          email: `fk${Date.now()}${Math.random()}@example.test`.toLowerCase(),
          fullName: 'FK test',
        },
      });
      return owner.$executeRaw`
        INSERT INTO school_memberships (school_id, user_id, branch_id)
        VALUES (${schoolId}::uuid, ${user.id}::uuid, ${branchId}::uuid)`;
    }

    it('rejects a membership of school A pointing at a branch of school B', async () => {
      await expect(insertMembership(A.id, mainBranch(B).id)).rejects.toThrow(
        /school_memberships_school_id_branch_id_fkey/,
      );
    });

    it('rejects assigning a school B role to a school A membership', async () => {
      const bRole = await owner.role.findFirst({ where: { schoolId: B.id, key: 'TEACHER' } });
      const aMember = await owner.schoolMembership.findFirst({ where: { schoolId: A.id } });
      await expect(
        owner.userRole.create({
          data: { schoolId: A.id, membershipId: aMember.id, roleId: bRole.id },
        }),
      ).rejects.toThrow();
    });

    it('accepts a membership pointing at a branch of the same school', async () => {
      await expect(insertMembership(A.id, mainBranch(A).id)).resolves.toBe(1);
    });
  });

  describe('per-school uniqueness and integrity rules', () => {
    it('allows the same branch code in different schools but not twice in one school', async () => {
      // Both schools already have a main branch with code MAIN.
      expect(mainBranch(A).code).toBe('MAIN');
      expect(mainBranch(B).code).toBe('MAIN');
      await withTenant(app, A.id, (tx) =>
        tx.schoolBranch.create({ data: { schoolId: A.id, code: 'NORTH', name: 'North' } }),
      );
      await withTenant(app, B.id, (tx) =>
        tx.schoolBranch.create({ data: { schoolId: B.id, code: 'NORTH', name: 'North' } }),
      );
      await expect(
        withTenant(app, A.id, (tx) =>
          tx.schoolBranch.create({ data: { schoolId: A.id, code: 'NORTH', name: 'Dup' } }),
        ),
      ).rejects.toMatchObject({ code: 'P2002' });
    });

    it('allows only one active main branch per school', async () => {
      await expect(
        withTenant(app, A.id, (tx) =>
          tx.schoolBranch.create({
            data: { schoolId: A.id, code: 'SECOND', name: 'Second', isMain: true },
          }),
        ),
      ).rejects.toMatchObject({ code: 'P2002' });
    });

    it('rejects values that break CHECK constraints', async () => {
      await expect(
        withTenant(app, A.id, (tx) =>
          tx.schoolBranding.update({ where: { schoolId: A.id }, data: { primaryColor: 'red' } }),
        ),
      ).rejects.toThrow(/school_branding_primary_chk/);
      await expect(
        owner.user.create({ data: { email: 'Upper@Example.test', fullName: 'X' } }),
      ).rejects.toThrow(/users_email_lower_chk/);
    });

    it('increments version and updated_at on every update (trigger)', async () => {
      const before = await owner.schoolBranding.findUnique({ where: { schoolId: A.id } });
      await withTenant(app, A.id, (tx) =>
        tx.schoolBranding.update({ where: { schoolId: A.id }, data: { displayName: 'Renamed' } }),
      );
      const after = await owner.schoolBranding.findUnique({ where: { schoolId: A.id } });
      expect(after.version).toBe(before.version + 1);
      expect(after.updatedAt.getTime()).toBeGreaterThanOrEqual(before.updatedAt.getTime());
    });
  });

  describe('change log', () => {
    it('records changes per school with server-ordered sequence and transaction id', async () => {
      const branch = mainBranch(A);
      await withTenant(app, A.id, (tx) =>
        tx.schoolBranch.update({
          where: { id: branch.id },
          data: { archivedAt: new Date(), isMain: false },
        }),
      );
      const rows = await withTenant(
        app,
        A.id,
        (tx) =>
          tx.$queryRaw`SELECT seq, txid::text AS txid, entity_type, entity_id::text AS entity_id, op, version
                     FROM change_log WHERE entity_id = ${branch.id}::uuid ORDER BY txid, seq`,
      );
      expect(rows.map((r) => r.op)).toEqual(['UPSERT', 'ARCHIVE']);
      expect(rows.map((r) => r.version)).toEqual([1, 2]);
      expect(BigInt(rows[1].txid)).toBeGreaterThan(BigInt(rows[0].txid));
      // School B never sees school A's change feed.
      const leaked = await withTenant(
        app,
        B.id,
        (tx) =>
          tx.$queryRaw`SELECT count(*)::int AS n FROM change_log WHERE entity_id = ${branch.id}::uuid`,
      );
      expect(leaked[0].n).toBe(0);
    });
  });

  describe('per-school number sequences', () => {
    it('issues distinct consecutive numbers under concurrency, independently per school', async () => {
      const issued = await Promise.all(
        Array.from({ length: 20 }, () => withTenant(app, A.id, (tx) => nextNumber(tx, 'receipt'))),
      );
      expect([...issued].sort((a, b) => a - b)).toEqual(
        Array.from({ length: 20 }, (_, i) => i + 1),
      );
      expect(await withTenant(app, B.id, (tx) => nextNumber(tx, 'receipt'))).toBe(1);
      expect(await withTenant(app, A.id, (tx) => nextNumber(tx, 'receipt', '2026'))).toBe(1);
    });

    it('returns the number when the surrounding transaction rolls back', async () => {
      expect(await withTenant(app, A.id, (tx) => nextNumber(tx, 'invoice'))).toBe(1);
      await expect(
        withTenant(app, A.id, async (tx) => {
          await nextNumber(tx, 'invoice');
          throw new Error('business rule failed');
        }),
      ).rejects.toThrow('business rule failed');
      expect(await withTenant(app, A.id, (tx) => nextNumber(tx, 'invoice'))).toBe(2);
    });

    it('cannot issue numbers without a tenant context', async () => {
      await expect(app.$transaction((tx) => nextNumber(tx, 'receipt'))).rejects.toThrow();
    });
  });
});
