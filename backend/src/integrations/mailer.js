import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import nodemailer from 'nodemailer';

/**
 * Outgoing mail. Drivers:
 *   file     – writes each message as JSON under MAIL_FILE_DIR (local development; open the file to
 *              follow an invitation or reset link)
 *   memory   – keeps messages in `mailer.sent` (automated tests)
 *   disabled – drops messages
 *   smtp     – sends through the SMTP server given by SMTP_* (any e-mail provider). The connection
 *              is always encrypted (certificate checked) unless SMTP_REQUIRE_TLS=false, which is
 *              refused in production.
 *
 * Message bodies can contain single-use links, so they are never written to the application log.
 */
/** The message could not be handed to the mail server. Its text never quotes the server. */
export class MailError extends Error {
  constructor() {
    super('The e-mail could not be sent');
    this.name = 'MailError';
  }
}

function smtpTransport(env) {
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE, // TLS from the first byte (port 465); otherwise STARTTLS
    requireTLS: !env.SMTP_SECURE && env.SMTP_REQUIRE_TLS,
    ...(env.SMTP_USER && { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

export function createMailer(env, logger) {
  const sent = [];
  const from = env.MAIL_FROM;
  const smtp = env.MAIL_DRIVER === 'smtp' ? smtpTransport(env) : null;

  async function send({ to, subject, text }) {
    const message = {
      id: randomUUID(),
      from,
      to,
      subject,
      text,
      createdAt: new Date().toISOString(),
    };
    if (smtp) {
      try {
        // An address object, so that a stored value can never become a list of recipients.
        await smtp.sendMail({ from, to: { name: '', address: to }, subject, text });
      } catch (err) {
        // Only codes are logged: the server's answer may quote the recipient.
        logger?.error(
          { mailId: message.id, code: err.code, smtpStatus: err.responseCode },
          'Mail could not be sent',
        );
        throw new MailError();
      }
    } else if (env.MAIL_DRIVER === 'memory') {
      sent.push(message);
    } else if (env.MAIL_DRIVER === 'file') {
      const dir = path.resolve(env.MAIL_FILE_DIR);
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, `${Date.now()}-${message.id}.json`),
        JSON.stringify(message, null, 2),
      );
    }
    // Only metadata is logged — never the body (it may hold a token).
    logger?.info({ mailId: message.id, driver: env.MAIL_DRIVER, subject }, 'Mail handled');
    return message.id;
  }

  return { send, sent };
}
