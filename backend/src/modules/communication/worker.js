/**
 * The background job: publishes announcements that are due and sends queued e-mail. The queue is
 * the database, so nothing is lost when the server restarts. A message is claimed with
 * FOR UPDATE SKIP LOCKED (two servers never take the same one) and retried with a growing pause.
 * Delivery is at-least-once: a crash between sending and recording it can send a message twice.
 */
import { withTenant } from '../../database/tenant.js';
import { publish } from './announcements.js';

export const MAX_ATTEMPTS = 5;
const PAUSE_MINUTES = [1, 5, 30, 120];
const CLAIM_MS = 5 * 60_000;
const BATCH = 25;

export async function processSchool({ prisma, mailer, logger }, schoolId, now = new Date()) {
  const run = (fn) => withTenant(prisma, schoolId, fn, { timeout: 30000 });
  const result = { published: 0, sent: 0, retried: 0, failed: 0 };

  await run(async (tx) => {
    const due = await tx.announcement.findMany({
      where: { schoolId, status: 'SCHEDULED', publishAt: { lte: now } },
      take: BATCH,
    });
    for (const row of due) {
      // Claimed by changing the version: a second worker finds nothing to update.
      const { count } = await tx.announcement.updateMany({
        where: { schoolId, id: row.id, version: row.version, status: 'SCHEDULED' },
        data: { version: { increment: 1 } },
      });
      if (!count) continue;
      await publish(tx, schoolId, row, now);
      result.published += 1;
    }
  });

  const until = new Date(now.getTime() + CLAIM_MS);
  const claimed = await run(
    (tx) => tx.$queryRaw`
      UPDATE notifications SET status = 'SENDING', locked_until = ${until},
             attempts = attempts + 1, updated_at = now()
       WHERE id IN (
         SELECT id FROM notifications
          WHERE channel = 'EMAIL'
            AND ((status = 'QUEUED' AND next_attempt_at <= ${now})
              OR (status = 'SENDING' AND locked_until < ${now}))
          ORDER BY next_attempt_at
          LIMIT ${BATCH}
          FOR UPDATE SKIP LOCKED)
      RETURNING id, recipient_email AS "to", subject, body, attempts`,
  );

  for (const m of claimed) {
    let data;
    try {
      await mailer.send({ to: m.to, subject: m.subject, text: m.body });
      data = { status: 'SENT', sentAt: new Date(), lastError: null, lockedUntil: null };
      result.sent += 1;
    } catch (err) {
      logger?.warn({ notificationId: m.id, attempts: m.attempts, err: err.message }, 'Send failed');
      const final = m.attempts >= MAX_ATTEMPTS;
      data = {
        status: final ? 'FAILED' : 'QUEUED',
        lastError: 'The message could not be sent',
        lockedUntil: null,
        ...(!final && {
          nextAttemptAt: new Date(now.getTime() + PAUSE_MINUTES[m.attempts - 1] * 60_000),
        }),
      };
      result[final ? 'failed' : 'retried'] += 1;
    }
    await run((tx) =>
      tx.notification.updateMany({ where: { schoolId, id: m.id, status: 'SENDING' }, data }),
    );
  }
  return result;
}

export async function processAll(deps, now) {
  const schools = await deps.prisma.school.findMany({
    where: { status: 'ACTIVE' },
    select: { id: true },
  });
  for (const { id } of schools) {
    try {
      await processSchool(deps, id, now);
    } catch (err) {
      // One school's failure never stops the others.
      deps.logger?.error({ err, schoolId: id }, 'Notification processing failed');
    }
  }
}

/** Runs the job every `everyMs`, never two runs at once. Returns a function that stops it. */
export function startWorker(deps, everyMs = 30_000) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await processAll(deps);
    } catch (err) {
      deps.logger?.error({ err }, 'Notification job failed');
    } finally {
      busy = false;
    }
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
