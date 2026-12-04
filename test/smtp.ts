import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import type { ParsedMail } from 'mailparser';
import type { AddressInfo } from 'node:net';

/** How the server answers: it rejects the first `rejections` mails, and answers each DATA after `delayMs`. */
export interface SmtpBehaviour {
  rejections?: number;
  delayMs?: number;
}

/** An SMTP server in this process: it keeps what it receives, parsed, and counts its connections. */
export interface TestSmtp {
  port: number;
  mails: (ParsedMail & { envelope: { from: string; to: string[] } })[];
  connections: { opened: number; closed: number };
  close(): Promise<void>;
}

export async function startSmtp(behaviour: SmtpBehaviour = {}): Promise<TestSmtp> {
  let rejections = behaviour.rejections || 0;
  const mails: TestSmtp['mails'] = [];
  const connections = { opened: 0, closed: 0 };
  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    logger: false,
    onConnect(_session, callback) {
      connections.opened++;
      callback();
    },
    onClose() {
      connections.closed++;
    },
    onData(stream, session, callback) {
      simpleParser(stream).then(
        mail => {
          setTimeout(() => {
            if (rejections > 0) {
              rejections--;
              const err = new Error('Mailbox unavailable') as Error & { responseCode: number };
              err.responseCode = 550;
              return callback(err);
            }
            mails.push(
              Object.assign(mail, {
                envelope: {
                  from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
                  to: session.envelope.rcptTo.map(rcpt => rcpt.address)
                }
              })
            );
            callback();
          }, behaviour.delayMs || 0);
        },
        err => callback(err)
      );
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.server.address() as AddressInfo).port;
  return {
    port,
    mails,
    connections,
    close: () => new Promise<void>(resolve => server.close(() => resolve()))
  };
}
