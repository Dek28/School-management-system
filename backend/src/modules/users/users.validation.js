import { z } from 'zod';

export const membershipParams = z.object({ id: z.string().uuid() });

export const listUsersQuery = z
  .object({
    status: z.enum(['INVITED', 'ACTIVE', 'SUSPENDED']).optional(),
    q: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

const roleIds = z.array(z.string().uuid()).max(20);

export const inviteUserSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    fullName: z.string().trim().min(2).max(200),
    roleIds: roleIds.min(1, 'Assign at least one role'),
  })
  .strict();

export const setRolesSchema = z.object({ roleIds, version: z.number().int().min(1) }).strict();

export const statusChangeSchema = z
  .object({ version: z.number().int().min(1), reason: z.string().trim().max(300).optional() })
  .strict();
