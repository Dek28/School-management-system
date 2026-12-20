import { z } from 'zod';
import { passwordSchema } from './password.js';

const email = z.string().trim().toLowerCase().email().max(254);
const token = z.string().min(20).max(200);

export const loginSchema = z
  .object({
    email,
    // Not passwordSchema: login must not reveal the password rules of an existing account.
    password: z.string().min(1).max(256),
    schoolId: z.string().uuid().optional(),
  })
  .strict();

export const switchSchoolSchema = z.object({ schoolId: z.string().uuid() }).strict();
export const forgotPasswordSchema = z.object({ email }).strict();
export const resetPasswordSchema = z.object({ token, password: passwordSchema }).strict();
export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(256), newPassword: passwordSchema })
  .strict()
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: 'New password must differ from the current one',
    path: ['newPassword'],
  });
export const invitationLookupSchema = z.object({ token }).strict();
export const acceptInvitationSchema = z
  .object({
    token,
    password: passwordSchema.optional(),
    fullName: z.string().trim().min(2).max(200).optional(),
  })
  .strict();
export const sessionIdParams = z.object({ id: z.string().uuid() });
