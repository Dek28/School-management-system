import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { createMailer, MailError } from '../src/integrations/mailer.js';

/** A minimal stand-in for an SMTP server; records what it is told. */
function fakeSmtp({ reject = false } = {}) {
  const seen = { commands: [], data: '' };
  const server = net.createServer((socket) => {
    let inData = false;
    let buffer = '';
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            socket.write('250 ok\r\n');
          } else seen.data += `${line}\n`;
          continue;
        }
        seen.commands.push(line);
        if (/^EHLO/i.test(line)) socket.write('250 test\r\n');
        else if (/^RCPT/i.test(line) && reject) socket.write(`550 no such user ${line}\r\n`);
        else if (/^DATA/i.test(line)) {
          inData = true;
          socket.write('354 go\r\n');
        } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, seen, port: server.address().port }));
  });
}

const env = (port, over = {}) => ({
  MAIL_DRIVER: 'smtp',
  MAIL_FROM: 'School <no-reply@school.test>',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: port,
  SMTP_SECURE: false,
  SMTP_REQUIRE_TLS: false,
  ...over,
});
const message = { to: 'parent@family.test', subject: 'Hello', text: 'A link' };

describe('smtp mail driver', () => {
  let fake;
  afterEach(() => fake?.server.close());

  it('hands one message to the server for one recipient', async () => {
    fake = await fakeSmtp();
    await createMailer(env(fake.port)).send(message);
    expect(fake.seen.commands.filter((c) => c.startsWith('RCPT'))).toEqual([
      'RCPT TO:<parent@family.test>',
    ]);
    expect(fake.seen.data).toContain('Subject: Hello');
    expect(fake.seen.data).toContain('A link');
  });

  it('never lets one stored value become several recipients or extra headers', async () => {
    fake = await fakeSmtp();
    const mailer = createMailer(env(fake.port));
    await mailer
      .send({ ...message, to: 'a@x.test, b@y.test', subject: 'Hi\r\nBcc: c@z.test' })
      .catch(() => {});
    expect(fake.seen.commands.filter((c) => c.startsWith('RCPT')).length).toBeLessThanOrEqual(1);
    expect(fake.seen.commands.join('\n')).not.toMatch(/RCPT TO:<(b@y|c@z)\.test>/);
    expect(fake.seen.data).not.toMatch(/^Bcc:/m);
  });

  it('refuses to send in clear text when encryption is required', async () => {
    fake = await fakeSmtp();
    const mailer = createMailer(env(fake.port, { SMTP_REQUIRE_TLS: true }));
    await expect(mailer.send(message)).rejects.toThrow(MailError);
    expect(fake.seen.data).toBe('');
  });

  it('reports a refusal without quoting the server or logging the address', async () => {
    fake = await fakeSmtp({ reject: true });
    const logged = [];
    const logger = { info: (o) => logged.push(o), error: (o) => logged.push(o) };
    await expect(createMailer(env(fake.port), logger).send(message)).rejects.toThrow(
      'The e-mail could not be sent',
    );
    expect(JSON.stringify(logged)).not.toContain('family.test');
  });
});

describe('mail configuration', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_ACCESS_SECRET: 'x'.repeat(40),
    MAIL_DRIVER: 'smtp',
  };

  it('needs a server, and user and password together', () => {
    expect(() => loadEnv(base)).toThrow(/SMTP_HOST/);
    expect(() => loadEnv({ ...base, SMTP_HOST: 'h', SMTP_USER: 'u' })).toThrow(/go together/);
    expect(loadEnv({ ...base, SMTP_HOST: 'h' })).toMatchObject({
      SMTP_PORT: 587,
      SMTP_REQUIRE_TLS: true,
    });
  });

  it('will not send unencrypted or from a placeholder address in production', () => {
    const prod = { ...base, NODE_ENV: 'production', SMTP_HOST: 'h' };
    expect(() => loadEnv(prod)).toThrow(/MAIL_FROM/);
    expect(() =>
      loadEnv({ ...prod, MAIL_FROM: 'a@school.org', SMTP_REQUIRE_TLS: 'false' }),
    ).toThrow(/encrypted/);
  });
});
