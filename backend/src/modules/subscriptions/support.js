import { z } from 'zod';
import { ApiError } from '../../utils/ApiError.js';

export const ticketBody = z
  .object({ subject: z.string().trim().min(1).max(150), body: z.string().trim().min(1).max(4000) })
  .strict();
export const messageBody = z.object({ body: z.string().trim().min(1).max(4000) }).strict();

export async function openTicket(tx, schoolId, userId, { subject, body }) {
  const ticket = await tx.supportTicket.create({ data: { schoolId, subject } });
  await tx.supportMessage.create({
    data: { schoolId, ticketId: ticket.id, fromPlatform: false, body, authorId: userId },
  });
  return ticket;
}

export async function getTicket(tx, id) {
  const ticket = await tx.supportTicket.findUnique({
    where: { id },
    include: {
      messages: {
        orderBy: { createdAt: 'asc' },
        select: { id: true, fromPlatform: true, body: true, createdAt: true },
      },
    },
  });
  if (!ticket) throw ApiError.notFound('Support request not found');
  return ticket;
}

export async function reply(tx, id, userId, body, fromPlatform) {
  const ticket = await getTicket(tx, id);
  await tx.supportMessage.create({
    data: { schoolId: ticket.schoolId, ticketId: id, fromPlatform, body, authorId: userId },
  });
  // A school writing again reopens the request.
  await tx.supportTicket.update({
    where: { id },
    data: { status: fromPlatform ? 'ANSWERED' : 'OPEN' },
  });
  return getTicket(tx, id);
}
