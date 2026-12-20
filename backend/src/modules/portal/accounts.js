import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { mapDbError } from '../academics/academics.service.js';
import { record, ruleViolation } from '../students/core.js';
import { ApiError } from '../../utils/ApiError.js';

const id = z.string().uuid();
const idParams = z.object({ id }).strict();
const accountSchema = z.discriminatedUnion('mode', [
  z
    .object({ mode: z.literal('invite'), email: z.string().trim().toLowerCase().email().max(254) })
    .strict(),
  z.object({ mode: z.literal('link'), membershipId: id }).strict(),
]);

/**
 * A student's own login. The login is a school membership holding the Student role, linked to
 * exactly one student record (and never to a guardian record: the database refuses both).
 */
export function createStudentAccounts({ usersService }) {
  const run = (req, fn) =>
    req
      .tenant((tx) => fn(tx, { schoolId: req.auth.schoolId, audit: req.audit }))
      .catch((e) => {
        throw mapDbError(e, 'That account is already linked to another student');
      });

  const load = async (tx, schoolId, studentId) => {
    const s = await tx.student.findFirst({ where: { schoolId, id: studentId } });
    if (!s) throw ApiError.notFound('Student not found');
    return s;
  };

  async function status(req, studentId) {
    return req.tenant(async (tx) => {
      const s = await load(tx, req.auth.schoolId, studentId);
      if (!s.membershipId) return { linked: false };
      const m = await tx.schoolMembership.findFirst({
        where: { schoolId: s.schoolId, id: s.membershipId },
        include: { user: { select: { email: true } } },
      });
      return { linked: true, membershipId: m.id, status: m.status, email: m.user.email };
    });
  }

  const attach = async (tx, ctx, studentId, membershipId, how) => {
    await tx.student.update({
      where: { schoolId_id: { schoolId: ctx.schoolId, id: studentId } },
      data: { membershipId, updatedById: ctx.audit.userId },
    });
    await record(
      tx,
      ctx,
      `student.account.${how}`,
      'student',
      { id: studentId },
      { metadata: { membershipId } },
    );
  };

  async function link(req, studentId, input) {
    if (input.mode === 'link') {
      await run(req, async (tx, ctx) => {
        const s = await load(tx, ctx.schoolId, studentId);
        if (s.membershipId) throw ruleViolation('This student already has an account');
        const m = await tx.schoolMembership.findFirst({
          where: {
            schoolId: ctx.schoolId,
            id: input.membershipId,
            userRoles: { some: { role: { key: 'STUDENT', archivedAt: null } } },
          },
        });
        if (!m)
          throw ruleViolation('That user is not a member of this school with the Student role');
        await attach(tx, ctx, studentId, m.id, 'link');
      });
    } else {
      const { student, roleId } = await req.tenant(async (tx) => {
        const s = await load(tx, req.auth.schoolId, studentId);
        if (s.membershipId) throw ruleViolation('This student already has an account');
        const role = await tx.role.findFirst({
          where: { schoolId: req.auth.schoolId, key: 'STUDENT' },
          select: { id: true },
        });
        return { student: s, roleId: role?.id };
      });
      const membership = await usersService.invite(req, {
        email: input.email,
        fullName: [student.firstName, student.lastName].join(' '),
        roleIds: [roleId],
      });
      await run(req, (tx, ctx) => attach(tx, ctx, studentId, membership.id, 'invite'));
    }
    return status(req, studentId);
  }

  async function unlink(req, studentId) {
    await run(req, async (tx, ctx) => {
      const s = await load(tx, ctx.schoolId, studentId);
      if (!s.membershipId) throw ruleViolation('There is no linked account');
      await attach(tx, ctx, studentId, null, 'unlink');
    });
    return status(req, studentId);
  }

  return { status, link, unlink };
}

export function createStudentAccountRoutes({ accounts, authenticate }) {
  const router = Router();
  router.use(authenticate);
  const guard = requirePermission('students.accounts');
  router.get(
    '/:id/account',
    guard,
    validate({ params: idParams }),
    handle(async (req, res) => sendOk(res, await accounts.status(req, req.validated.params.id))),
  );
  router.post(
    '/:id/account',
    guard,
    validate({ params: idParams, body: accountSchema }),
    handle(async (req, res) =>
      sendOk(res, await accounts.link(req, req.validated.params.id, req.validated.body)),
    ),
  );
  router.delete(
    '/:id/account',
    guard,
    validate({ params: idParams }),
    handle(async (req, res) => sendOk(res, await accounts.unlink(req, req.validated.params.id))),
  );
  return router;
}
