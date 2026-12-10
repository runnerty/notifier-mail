import { test, describe, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// (ajv is here through eslint: it is only used by these tests, to check params as Runnerty does)
import Ajv = require('ajv');
import { SESv2Client } from '@aws-sdk/client-sesv2';
import MailNotifier = require('../src/index');
import { startSmtp } from './smtp';
import type { TestSmtp } from './smtp';

const LITERAL_VALUES = Symbol.for('runnerty.interpreter.literalValues');
const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

// The templates: templateDir/<template>/html.html and text.txt.
const templateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runnerty-notifier-mail-test-'));
fs.mkdirSync(path.join(templateDir, 'alerts'));
fs.writeFileSync(path.join(templateDir, 'alerts', 'html.html'), '<h1>@GV(subject)</h1><p>@GV(message)</p>');
fs.writeFileSync(path.join(templateDir, 'alerts', 'text.txt'), '@GV(subject): @GV(message)');
const attachmentFile = path.join(templateDir, 'logo.txt');
fs.writeFileSync(attachmentFile, 'logo');

let smtp: TestSmtp;
before(async () => {
  smtp = await startSmtp();
});
after(async () => {
  await smtp.close();
  fs.rmSync(templateDir, { recursive: true, force: true });
});

const sesSend = SESv2Client.prototype.send;
afterEach(() => {
  SESv2Client.prototype.send = sesSend;
});

const sent = () => smtp.mails.splice(0);

/** The config of the notifier (config.json: notifiers). A value that is undefined is a key that is not there. */
const config = (over: Record<string, unknown> = {}) =>
  Object.fromEntries(
    Object.entries({
      id: 'mail_default',
      type: '@runnerty-notifier-mail',
      from: 'Runnerty <runnerty@example.test>',
      to: ['ops@example.test'],
      transport: { host: '127.0.0.1', port: smtp.port, secure: false, ignoreTLS: true },
      templateDir,
      template: 'alerts',
      ...over
    }).filter(([, value]) => value !== undefined)
  );

/** A notifier as runnerty creates it, for a notification of the plan. */
function build(notification: Record<string, unknown>, configOver: Record<string, unknown> = {}) {
  const logs: unknown[][] = [];
  const notifier = new MailNotifier({
    notification: { id: 'mail_default', ...notification, config: config(configOver) },
    checkNotifierParams: () => {},
    runtime: { config: {}, notifierList: {}, notificationsList: {} },
    logger: { log: (...args: unknown[]) => logs.push(args) }
  });
  return { notifier, logs };
}

/** What send receives: the notification with the config of its notifier, interpreted. */
const message = (over: Record<string, unknown> = {}) =>
  ({ ...config(), subject: 'Chain LOAD failed', message: 'Process P1: exit 1', ...over }) as any;

describe('SMTP', () => {
  test('sends the mail when it is sent, with the templates interpreted', async () => {
    sent();
    const { notifier, logs } = build({});
    await notifier.send(
      message({
        to: ['Ops <ops@example.test>', 'dev@example.test'],
        cc: ['cc@example.test'],
        bcc: ['bcc@example.test'],
        attachments: [{ filename: 'logo.txt', path: attachmentFile, cid: 'logo@runnerty' }]
      })
    );
    // (send ends when the mail has been sent: the queue of the notifier waits for it)
    const [mail] = sent();
    assert.deepEqual(logs, []);
    assert.equal(mail.from?.text, '"Runnerty" <runnerty@example.test>');
    assert.deepEqual(mail.envelope.to, ['ops@example.test', 'dev@example.test', 'cc@example.test', 'bcc@example.test']);
    assert.equal(mail.subject, 'Chain LOAD failed');
    assert.equal(mail.html, '<h1>Chain LOAD failed</h1><p>Process P1: exit 1</p>');
    assert.equal(mail.text?.trim(), 'Chain LOAD failed: Process P1: exit 1');
    assert.deepEqual(
      mail.attachments.map(a => [a.filename, a.cid, a.content.toString()]),
      [['logo.txt', 'logo@runnerty', 'logo']]
    );
  });

  test('a notification of runnerty: the values of the event are interpreted once, data is written as it is', async () => {
    sent();
    const { notifier } = build({
      subject: 'ERROR - CHAIN @GV(CHAIN_ID)',
      message: 'ERROR: @GV(PROCESS_EXEC_ERR_OUTPUT)'
    });
    await notifier.init();
    // The error output of a process is data: an expression in it is text.
    await notifier.notificate({
      CHAIN_ID: 'LOAD',
      PROCESS_EXEC_ERR_OUTPUT: 'no file @GV(CHAIN_ID)',
      [LITERAL_VALUES]: ['PROCESS_EXEC_ERR_OUTPUT']
    } as Record<string, unknown>);
    await sleep(100);
    const [mail] = sent();
    assert.equal(mail.subject, 'ERROR - CHAIN LOAD');
    assert.equal(mail.html, '<h1>ERROR - CHAIN LOAD</h1><p>ERROR: no file @GV(CHAIN_ID)</p>');
  });

  test('the templates read the notification (subject, message...), not the values of the event', async () => {
    sent();
    fs.mkdirSync(path.join(templateDir, 'event'));
    fs.writeFileSync(path.join(templateDir, 'event', 'html.html'), '<p>@GV(subject)</p><p>[@GV(CHAIN_ID)]</p>');
    fs.writeFileSync(path.join(templateDir, 'event', 'text.txt'), '@GV(message)');
    const { notifier } = build({ subject: 'Chain @GV(CHAIN_ID)', message: 'x' }, { template: 'event' });
    await notifier.init();
    await notifier.notificate({ CHAIN_ID: 'LOAD' });
    await sleep(100);
    const [mail] = sent();
    // (the value of the event is in the subject, which the notification wrote; the template itself does not see it)
    assert.equal(mail.html, '<p>Chain LOAD</p><p>[]</p>');
  });

  test('the sample of the README: @HTMLESCAPE writes the outputs of the process as text in the HTML', async () => {
    sent();
    const readme = fs.readFileSync(path.join(__dirname, '..', '..', 'README.md'), 'utf8');
    const sample = /### Plan sample:[\s\S]*?```json\n([\s\S]*?)```/.exec(readme);
    assert.ok(sample);
    const { subject, message } = JSON.parse(sample[1]).notifications.on_fail[0];
    const { notifier } = build({ subject, message });
    await notifier.init();
    await notifier.notificate({
      PROCESS_ID: 'P1',
      CHAIN_ID: 'LOAD',
      PROCESS_EXEC_COMMAND_EXECUTED: 'cat <in> | load',
      PROCESS_EXEC_ERR_OUTPUT: '<img src="http://x.test/a.png"> & @GV(CHAIN_ID)',
      [LITERAL_VALUES]: ['PROCESS_EXEC_COMMAND_EXECUTED', 'PROCESS_EXEC_ERR_OUTPUT']
    } as Record<string, unknown>);
    await sleep(100);
    const [mail] = sent();
    assert.equal(mail.subject, 'ERROR - PROCESS P1 CHAIN LOAD');
    assert.equal(
      mail.html,
      '<h1>ERROR - PROCESS P1 CHAIN LOAD</h1><p>CMD:<br> cat &lt;in&gt; | load<br>ERROR:<br>' +
        '&lt;img src=&quot;http://x.test/a.png&quot;&gt; &amp; @GV(CHAIN_ID)</p>'
    );
  });

  test('a `to` in the notification wins over the one of the config of the notifier', async () => {
    sent();
    // (module-core 4: the params of the notification win, key by key; in 3.x the config replaced them)
    const withBoth = build({ subject: 'x', message: 'x', to: ['plan@example.test'] });
    await withBoth.notifier.init();
    await withBoth.notifier.notificate({});
    // Without it in the notification, the one of the config is who receives the mail:
    const onlyConfig = build({ subject: 'x', message: 'x' });
    await onlyConfig.notifier.init();
    await onlyConfig.notifier.notificate({});
    await sleep(150);
    assert.deepEqual(
      sent().map(mail => mail.envelope.to),
      [['plan@example.test'], ['ops@example.test']]
    );
  });

  test('the queue of the notifier sends one mail at a time (maxConcurrents)', async () => {
    const slow = await startSmtp({ delayMs: 200 });
    try {
      const { notifier } = build(
        { subject: 'One', message: 'x' },
        { transport: { host: '127.0.0.1', port: slow.port, ignoreTLS: true }, maxConcurrents: 1 }
      );
      await notifier.init();
      void notifier.notificate({});
      void notifier.notificate({});
      await sleep(150);
      assert.equal(slow.connections.opened, 1);
      await sleep(600);
      assert.equal(slow.mails.length, 2);
      assert.equal(slow.connections.opened, 2);
    } finally {
      await slow.close();
    }
  });

  test('a pooled transport (pool=true) closes its connection when the mail is sent', async () => {
    sent();
    const { notifier } = build({});
    await notifier.send(message({ transport: `smtp://127.0.0.1:${smtp.port}/?pool=true&ignoreTLS=true` }));
    assert.equal(sent().length, 1);
    await sleep(200);
    // (every connection that the tests opened is closed: the pool too)
    assert.equal(smtp.connections.closed, smtp.connections.opened);
  });

  test('disable: nothing is sent', async () => {
    sent();
    const { notifier, logs } = build({});
    await notifier.send(message({ disable: true }));
    assert.deepEqual(logs, [['warn', 'Mail sender is disable.']]);
    assert.equal(sent().length, 0);
  });
});

describe('errors (logged; a notifier does not fail the chain)', () => {
  test('a template that does not exist', async () => {
    const { notifier, logs } = build({});
    await notifier.send(message({ template: 'none' }));
    assert.equal(logs.length, 1);
    assert.equal(logs[0][0], 'error');
    assert.match(String(logs[0][1]), /^Mail sender: ENOENT.*none/);
  });

  test('a mail that the server rejects, and the next one, which is sent', async () => {
    const flaky = await startSmtp({ rejections: 1 });
    try {
      const { notifier, logs } = build({});
      const transport = { host: '127.0.0.1', port: flaky.port, ignoreTLS: true };
      await notifier.send(message({ transport, subject: 'First' }));
      assert.equal(logs.length, 1);
      assert.equal(logs[0][0], 'error');
      assert.match(String(logs[0][1]), /^Mail sender: .*Mailbox unavailable/);
      // The same notifier sends the next notification:
      await notifier.send(message({ transport, subject: 'Second' }));
      assert.equal(logs.length, 1);
      assert.deepEqual(
        flaky.mails.map(mail => mail.subject),
        ['Second']
      );
    } finally {
      await flaky.close();
    }
  });

  test('without recipients', async () => {
    const { notifier, logs } = build({});
    await notifier.send(message({ to: undefined }));
    assert.equal(logs[0][0], 'error');
    assert.match(String(logs[0][1]), /^Mail sender: .*No recipients defined/);
  });
});

describe('SES (a fake of the SESv2 client)', () => {
  function fakeSes(answer: (input: any) => Promise<unknown>) {
    const calls: { input: any; region: string }[] = [];
    SESv2Client.prototype.send = async function (this: SESv2Client, command: any) {
      calls.push({ input: command.input, region: await this.config.region() });
      return answer(command.input);
    } as any;
    return calls;
  }

  test('sends the raw mail with SendEmail of SESv2, with the fields of SendRawEmail translated', async () => {
    const calls = fakeSes(async () => ({ MessageId: 'ses-message-id' }));
    const { notifier, logs } = build({});
    await notifier.send(
      message({
        transport: { service: 'SES', region: 'eu-west-1', ses: { Tags: [{ Name: 'team', Value: 'data' }] } },
        ses: { ConfigurationSetName: 'alerts' }
      })
    );
    assert.deepEqual(logs, []);
    assert.equal(calls.length, 1);
    const { input, region } = calls[0];
    assert.equal(region, 'eu-west-1');
    assert.equal(input.FromEmailAddress, 'Runnerty <runnerty@example.test>');
    assert.deepEqual(input.Destination, { ToAddresses: ['ops@example.test'] });
    assert.deepEqual(input.EmailTags, [{ Name: 'team', Value: 'data' }]);
    assert.equal(input.ConfigurationSetName, 'alerts');
    const raw = Buffer.from(input.Content.Raw.Data).toString();
    assert.match(raw, /^Subject: Chain LOAD failed\r$/m);
    assert.match(raw, /<h1>Chain LOAD failed<\/h1>/);
  });

  test('the ses fields of a notification are sent, also without transport.ses', async () => {
    const calls = fakeSes(async () => ({ MessageId: 'ses-message-id' }));
    const { notifier, logs } = build({});
    await notifier.send(
      message({ transport: { service: 'SES', region: 'eu-west-1' }, ses: { ConfigurationSetName: 'alerts' } })
    );
    assert.deepEqual(logs, []);
    assert.equal(calls[0].input.ConfigurationSetName, 'alerts');
  });

  test('an error of SES is logged', async () => {
    fakeSes(async () => {
      throw Object.assign(new Error('Email address is not verified.'), { name: 'MessageRejected' });
    });
    const { notifier, logs } = build({});
    await notifier.send(message({ transport: { service: 'SES', region: 'eu-west-1' } }));
    assert.deepEqual(logs, [['error', 'Mail sender: Email address is not verified.']]);
  });

  test('without a region', async () => {
    const calls = fakeSes(async () => ({ MessageId: 'x' }));
    const { notifier, logs } = build({});
    await notifier.send(message({ transport: { service: 'SES' } }));
    assert.deepEqual(logs, [['error', 'Mail sender: Must indicate the region to use SES transport']]);
    assert.equal(calls.length, 0);
  });
});

describe('schema and scaffold', () => {
  const root = path.join(__dirname, '..', '..');
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'schema.json'), 'utf8'));
  const ajv = new Ajv({ allErrors: true });
  const params = ajv.compile(schema.definitions.params);
  const configSchema = ajv.compile(schema.definitions.config);

  test('to, cc and bcc are a list or a text, in the notification and in the config', () => {
    const notification = { id: 'mail_default', subject: 'x', message: 'x' };
    assert.ok(params({ ...notification, to: ['a@example.test'], cc: ['b@example.test'], bcc: ['c@example.test'] }));
    assert.ok(params({ ...notification, to: 'a@example.test', cc: '@GV(CC)' }), JSON.stringify(params.errors));
    assert.ok(!params({ ...notification, to: 5 }));
    const notifier = {
      id: 'mail_default',
      type: '@runnerty-notifier-mail',
      transport: 'smtp://smtp.example.test',
      templateDir: 'templates',
      template: 'alerts'
    };
    assert.ok(configSchema({ ...notifier, to: 'a@example.test' }), JSON.stringify(configSchema.errors));
    assert.ok(configSchema({ ...notifier, to: ['a@example.test'], bcc: ['c@example.test'] }));
    assert.ok(!configSchema({ ...notifier, to: 5 }));
    assert.ok(!configSchema({ ...notifier, bcc: 5 }));
  });

  // The README says that a notification (or the config) can carry `ses`; the schema did not have it.
  test('ses is an object of SendEmail fields, in the notification and in the config', () => {
    const notification = { id: 'mail_default', subject: 'x', message: 'x' };
    assert.deepEqual(schema.definitions.params.properties.ses, { type: 'object' });
    assert.deepEqual(schema.definitions.config.properties.ses, { type: 'object' });
    assert.ok(params({ ...notification, ses: { EmailTags: [{ Name: 'a', Value: 'b' }] } }));
    assert.ok(!params({ ...notification, ses: 'ConfigurationSetName' }));
    const notifier = {
      id: 'mail_default',
      type: '@runnerty-notifier-mail',
      transport: { service: 'SES', region: 'eu-west-1' },
      templateDir: 'templates',
      template: 'alerts'
    };
    assert.ok(configSchema({ ...notifier, ses: { ConfigurationSetName: 'alerts' } }));
    assert.ok(!configSchema({ ...notifier, ses: 'alerts' }));
  });

  test('the notifiers of the scaffold are valid, without params that the notifier does not have', () => {
    const scaffold = JSON.parse(fs.readFileSync(path.join(root, 'scaffold', 'config.json'), 'utf8'));
    assert.ok(scaffold.notifiers.length > 0);
    for (const notifier of scaffold.notifiers) {
      assert.ok(configSchema(notifier), `${notifier.id}: ${JSON.stringify(configSchema.errors)}`);
      // (the notifier does not render EJS: that is of the executor)
      assert.equal(Object.hasOwn(notifier, 'ejsRender'), false, notifier.id);
      if (typeof notifier.transport === 'string') {
        assert.doesNotThrow(() => decodeURIComponent(new URL(notifier.transport).username), notifier.transport);
      }
    }
  });
});

describe('the samples', () => {
  // The README and the files that `runnerty add` copies named domains that exist and are of someone else
  // (mail.com, mailsender.com, host.com): a sample that is run as it is must not reach them.
  test('name no domain but the ones for examples, and the ones of the services they are of', () => {
    const root = path.join(__dirname, '..', '..');
    const allowed =
      /(^|\.)(example\.(com|org)|github\.com|githubusercontent\.com|npmjs\.com|amazonaws\.com|sparkpostmail\.com|nodemailer\.com|w3\.org)$/;
    const files = ['README.md'];
    const folder = (dir: string): void => {
      for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        if (entry.isDirectory()) folder(path.join(dir, entry.name));
        else if (/\.(json|md|txt|html|sql|js)$/.test(entry.name)) files.push(path.join(dir, entry.name));
      }
    };
    folder('scaffold');
    for (const file of files) {
      // (an "@" in the user of a URL is written %40)
      const text = fs.readFileSync(path.join(root, file), 'utf8').replaceAll('%40', '@');
      const named = text.match(/[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|net|org)\b/gi);
      assert.deepEqual(
        (named ?? []).filter(domain => !allowed.test(domain.toLowerCase())),
        [],
        file
      );
    }
  });
});
