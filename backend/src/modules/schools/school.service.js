import { randomUUID } from 'node:crypto';
import { DEFAULT_ENABLED_MODULES, MODULE_KEYS, SCHOOL_STATUS } from '@sms/shared';
import { withTenant } from '../../database/tenant.js';
import { ApiError } from '../../utils/ApiError.js';
import { schoolRepository as repo } from './school.repository.js';
import {
  administratorSchema,
  registerSchoolSchema,
  setModulesSchema,
  suspendSchoolSchema,
  updateBrandingSchema,
  uuidSchema,
} from './school.validation.js';

/** Allowed school status transitions. */
const TRANSITIONS = {
  [SCHOOL_STATUS.PENDING_SETUP]: [SCHOOL_STATUS.ACTIVE],
  [SCHOOL_STATUS.ACTIVE]: [SCHOOL_STATUS.SUSPENDED],
  [SCHOOL_STATUS.SUSPENDED]: [SCHOOL_STATUS.ACTIVE],
};

export function canTransition(from, to) {
  return (TRANSITIONS[from] ?? []).includes(to);
}

const conflict = (message) => new ApiError(409, 'CONFLICT', message);

/**
 * School onboarding services (platform administration). the multi-school module exposes no HTTP endpoints for
 * these; the authentication module wraps them in authenticated, permission-checked routes and audit logging.
 *
 * `onAdministratorAdded(tx, ctx)` (optional) runs inside the transaction for each new administrator.
 * `actorUserId` is the platform user performing the action (null for seed/system).
 */
export function createSchoolService({ prisma, onAdministratorAdded } = {}) {
  async function loadSchool(tx, schoolId) {
    const school = await repo.findSchool(tx, schoolId);
    if (!school) throw ApiError.notFound('School not found');
    return school;
  }

  async function changeStatus(schoolId, to, { actorUserId = null, reason } = {}) {
    uuidSchema.parse(schoolId);
    return withTenant(prisma, schoolId, async (tx) => {
      const school = await loadSchool(tx, schoolId);
      if (!canTransition(school.status, to)) {
        throw new ApiError(
          409,
          'INVALID_STATE_TRANSITION',
          `Cannot change school status from ${school.status} to ${to}`,
        );
      }
      if (to === SCHOOL_STATUS.ACTIVE) {
        // Initial configuration must be complete before the first activation.
        const full = await repo.overview(tx, schoolId);
        const missing = [];
        if (!full.settings) missing.push('settings');
        if (!full.branding) missing.push('branding');
        if (!full.branches.some((b) => b.isMain)) missing.push('main branch');
        if (full.memberships.length === 0) missing.push('administrator');
        if (missing.length) {
          throw new ApiError(409, 'CONFLICT', `School setup incomplete: ${missing.join(', ')}`);
        }
      }
      const now = new Date();
      const data =
        to === SCHOOL_STATUS.ACTIVE
          ? {
              status: to,
              activatedAt: now,
              suspendedAt: null,
              suspensionReason: null,
              updatedById: actorUserId,
            }
          : { status: to, suspendedAt: now, suspensionReason: reason, updatedById: actorUserId };
      const { count } = await repo.updateSchoolStatus(tx, schoolId, {
        fromStatuses: [school.status],
        version: school.version,
        data,
      });
      if (count !== 1)
        throw new ApiError(409, 'VERSION_CONFLICT', 'School was changed by someone else');
      return loadSchool(tx, schoolId);
    });
  }

  async function addAdministrator(tx, schoolId, admin, actorUserId, branchId, hook) {
    const user = await repo.findOrCreateUser(tx, admin);
    const existing = await repo.findMembership(tx, schoolId, user.id);
    if (existing) return { user, membership: existing, created: false };
    const membership = await repo.createMembership(tx, {
      schoolId,
      userId: user.id,
      branchId,
      status: 'INVITED', // becomes ACTIVE when the invitation is accepted
      createdById: actorUserId,
      updatedById: actorUserId,
    });
    // System roles, SCHOOL_ADMIN assignment and the invitation join this same transaction.
    const run = hook ?? onAdministratorAdded;
    const extra = run ? await run(tx, { schoolId, user, membership, actorUserId }) : undefined;
    return { user, membership, created: true, extra };
  }

  return {
    /**
     * Registers a school with its settings, branding, main branch, module switches and first
     * administrator in ONE transaction. The school starts in PENDING_SETUP.
     */
    async registerSchool(input, { actorUserId = null, onAdministratorAdded: hook } = {}) {
      const data = registerSchoolSchema.parse(input);
      const schoolId = randomUUID();
      const enabled = new Set(data.modules ?? DEFAULT_ENABLED_MODULES);
      try {
        return await withTenant(prisma, schoolId, async (tx) => {
          await repo.createSchool(tx, {
            id: schoolId,
            code: data.code,
            name: data.name,
            type: data.type,
            email: data.email ?? null,
            phone: data.phone ?? null,
            addressLine1: data.addressLine1 ?? null,
            addressLine2: data.addressLine2 ?? null,
            city: data.city ?? null,
            region: data.region ?? null,
            country: data.country,
            timezone: data.timezone,
            defaultLanguage: data.defaultLanguage,
            defaultCurrency: data.defaultCurrency,
            createdById: actorUserId,
            updatedById: actorUserId,
          });
          await repo.createSettings(tx, { schoolId, updatedById: actorUserId });
          await repo.createBranding(tx, {
            schoolId,
            displayName: data.branding.displayName ?? data.name,
            logoUrl: data.branding.logoUrl ?? null,
            ...(data.branding.primaryColor && { primaryColor: data.branding.primaryColor }),
            ...(data.branding.sidebarColor && { sidebarColor: data.branding.sidebarColor }),
            updatedById: actorUserId,
          });
          const branch = await repo.createBranch(tx, {
            schoolId,
            code: data.mainBranch.code,
            name: data.mainBranch.name,
            isMain: true,
            createdById: actorUserId,
            updatedById: actorUserId,
          });
          await repo.createModules(
            tx,
            MODULE_KEYS.map((moduleKey) => ({
              schoolId,
              moduleKey,
              enabled: enabled.has(moduleKey),
              updatedById: actorUserId,
            })),
          );
          await addAdministrator(tx, schoolId, data.administrator, actorUserId, branch.id, hook);
          return repo.overview(tx, schoolId);
        });
      } catch (err) {
        if (err?.code === 'P2002' && String(err.meta?.target ?? '').includes('code')) {
          throw conflict(`School code ${data.code} is already registered`);
        }
        throw err;
      }
    },

    activateSchool: (schoolId, opts) => changeStatus(schoolId, SCHOOL_STATUS.ACTIVE, opts),

    async suspendSchool(schoolId, input, opts = {}) {
      const { reason } = suspendSchoolSchema.parse(input);
      return changeStatus(schoolId, SCHOOL_STATUS.SUSPENDED, { ...opts, reason });
    },

    async assignAdministrator(
      schoolId,
      input,
      { actorUserId = null, onAdministratorAdded: hook } = {},
    ) {
      uuidSchema.parse(schoolId);
      const admin = administratorSchema.parse(input);
      return withTenant(prisma, schoolId, async (tx) => {
        await loadSchool(tx, schoolId);
        const main = await repo.findMainBranch(tx, schoolId);
        return addAdministrator(tx, schoolId, admin, actorUserId, main?.id ?? null, hook);
      });
    },

    async updateBranding(schoolId, input, { actorUserId = null } = {}) {
      uuidSchema.parse(schoolId);
      const { version, ...changes } = updateBrandingSchema.parse(input);
      return withTenant(prisma, schoolId, async (tx) => {
        const { count } = await repo.updateBranding(tx, schoolId, version, {
          ...changes,
          updatedById: actorUserId,
        });
        if (count !== 1) {
          const current = await repo.findBranding(tx, schoolId);
          if (!current) throw ApiError.notFound('School not found');
          throw new ApiError(409, 'VERSION_CONFLICT', 'Branding was changed by someone else', {
            currentVersion: current.version,
          });
        }
        return repo.findBranding(tx, schoolId);
      });
    },

    async setModules(schoolId, input, { actorUserId = null } = {}) {
      uuidSchema.parse(schoolId);
      const changes = setModulesSchema.parse(input);
      return withTenant(prisma, schoolId, async (tx) => {
        await loadSchool(tx, schoolId);
        for (const [key, enabled] of Object.entries(changes)) {
          await repo.upsertModule(tx, schoolId, key, enabled, actorUserId);
        }
        return (await repo.overview(tx, schoolId)).modules;
      });
    },

    async getOverview(schoolId) {
      uuidSchema.parse(schoolId);
      return withTenant(prisma, schoolId, async (tx) => {
        const overview = await repo.overview(tx, schoolId);
        if (!overview) throw ApiError.notFound('School not found');
        return overview;
      });
    },
  };
}
