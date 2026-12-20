import { z } from 'zod';

/** What a device may queue: a loan to a student, or the return of a copy. */
export const offlineCirculation = z
  .object({
    type: z.enum(['LOAN', 'RETURN']),
    copyId: z.string().uuid(),
    studentId: z.string().uuid().nullable().default(null),
    onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict()
  .refine((v) => v.type === 'RETURN' || v.studentId, 'A loan needs a borrower');
