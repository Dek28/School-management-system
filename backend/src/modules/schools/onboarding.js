import { createInvitation } from '../auth/auth.service.js';
import { syncSystemRoles } from '../roles/rbac.js';

/**
 * Hook for createSchoolService().registerSchool / assignAdministrator. Runs INSIDE the onboarding
 * transaction: syncs the school's system roles, gives the new administrator SCHOOL_ADMIN and creates
 * a single-use invitation. The raw token goes into `outbox`; send it only after the commit.
 */
export function administratorOnboarding(outbox) {
  return async (tx, { schoolId, user, membership, actorUserId }) => {
    const roleIds = await syncSystemRoles(tx, schoolId);
    await tx.userRole.create({
      data: {
        schoolId,
        membershipId: membership.id,
        roleId: roleIds.SCHOOL_ADMIN,
        createdById: actorUserId,
      },
    });
    const token = await createInvitation(tx, {
      schoolId,
      membershipId: membership.id,
      actorUserId,
    });
    outbox.push({ to: user.email, fullName: user.fullName, token });
  };
}
