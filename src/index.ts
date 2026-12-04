import path = require('path');
import fs = require('fs');
import nodemailer = require('nodemailer');
import interpreter = require('@runnerty/interpreter-core');
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { Notifier } from '@runnerty/module-core';
import type { Attachment, SendMailOptions, Transporter } from 'nodemailer';

const fsp = fs.promises;

/** The transport of the config: a connection URL, the options of nodemailer, or SES. */
type TransportParams =
  | string
  | (Record<string, unknown> & {
      /** "SES" to send with Amazon SES. */
      service?: string;
      region?: string;
      /** More fields of the call to SES (see sesV2Fields). */
      ses?: Record<string, unknown>;
    });

/** A notification and the config of the notifier (see schema.json), interpreted. */
interface MailNotification {
  disable?: boolean;
  from?: string;
  transport?: TransportParams;
  /** The template is the folder templateDir/template, with an html.html and a text.txt. */
  templateDir: string;
  template: string;
  to?: string[] | string;
  cc?: string[] | string;
  bcc?: string[] | string;
  subject?: string;
  message?: string;
  attachments?: Attachment[];
  /** More fields of the call to SES for this mail (with transport.ses). */
  ses?: Record<string, unknown>;
  [param: string]: unknown;
}

/** The fields of SendRawEmail (SES v1) that SendEmail (SESv2) names in another way. */
const SES_V1_FIELDS: Record<string, string> = {
  Tags: 'EmailTags',
  FromArn: 'FromEmailAddressIdentityArn',
  SourceArn: 'FromEmailAddressIdentityArn',
  ReturnPathArn: 'FeedbackForwardingEmailAddressIdentityArn',
  Source: 'FromEmailAddress'
};

/**
 * The fields for SES with the names of SESv2. Nodemailer 7 and newer send with SendEmail of SESv2: a config
 * written for SendRawEmail ("Tags", for example) keeps working. A field written with its SESv2 name wins.
 */
function sesV2Fields(fields: Record<string, unknown>): Record<string, unknown> {
  const res: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(fields)) {
    if (name === 'Destinations') {
      if (!Object.hasOwn(fields, 'Destination')) res.Destination = { ToAddresses: value };
    } else if (Object.hasOwn(SES_V1_FIELDS, name)) {
      if (!Object.hasOwn(fields, SES_V1_FIELDS[name])) res[SES_V1_FIELDS[name]] = value;
    } else {
      res[name] = value;
    }
  }
  return res;
}

/** A list of addresses as nodemailer takes it. */
const addresses = (list: string[] | string): string => (Array.isArray(list) ? list.join(',') : String(list));

class mailNotifier extends Notifier<MailNotification> {
  /** Sends the mail of a notification; it ends (and the queue of the notifier goes on) once it is sent. */
  override async send(notification: MailNotification): Promise<void> {
    let transport: Transporter | undefined;
    try {
      if (notification.disable) {
        this.logger.log('warn', 'Mail sender is disable.');
        await this.end({ messageLog: 'Mail sender is disable.' });
        return;
      }

      notification.to = notification.to ? addresses(notification.to) : '';
      notification.cc = notification.cc ? addresses(notification.cc) : '';
      notification.bcc = notification.bcc ? addresses(notification.bcc) : '';

      const templateDir = path.resolve(notification.templateDir, notification.template);
      const [htmlTemplate, textTemplate] = await Promise.all([
        fsp.readFile(path.resolve(templateDir, 'html.html'), 'utf8'),
        fsp.readFile(path.resolve(templateDir, 'text.txt'), 'utf8')
      ]);
      const [html, text]: string[] = await Promise.all([
        this.interpretTemplate(htmlTemplate, notification),
        this.interpretTemplate(textTemplate, notification)
      ]);

      const mailOptions: SendMailOptions & { ses?: Record<string, unknown> } = {
        from: notification.from,
        to: notification.to,
        cc: notification.cc,
        bcc: notification.bcc,
        subject: notification.subject,
        text,
        html,
        attachments: notification.attachments
      };

      const transportParams = notification.transport;
      if (typeof transportParams === 'object' && transportParams?.service === 'SES') {
        // SES transport
        if (!transportParams.region) throw new Error('Must indicate the region to use SES transport');
        const sesClient = new SESv2Client({ region: transportParams.region });
        transport = nodemailer.createTransport({ SES: { sesClient, SendEmailCommand } });
        if (transportParams.ses) {
          mailOptions.ses = sesV2Fields({ ...transportParams.ses, ...notification.ses });
        }
        try {
          await transport.sendMail(mailOptions);
        } finally {
          sesClient.destroy();
        }
      } else {
        // SMTP transport
        transport = nodemailer.createTransport(transportParams as Parameters<typeof nodemailer.createTransport>[0]);
        await transport.sendMail(mailOptions);
      }
      await this.end();
    } catch (err) {
      await this.end({ end: 'error', messageLog: `Mail sender: ${err instanceof Error ? err.message : err}` });
    } finally {
      // A pooled transport (pool=true) keeps its connections open until it is closed:
      transport?.close();
    }
  }

  /**
   * A template interpreted with the values of the notification (@GV(subject), @GV(message)...). They were already
   * interpreted with the values of the event: what they have now is data, and it is used as it is.
   */
  async interpretTemplate(template: string, notification: MailNotification): Promise<string> {
    const values: interpreter.Values = { ...notification };
    values[interpreter.LITERAL_VALUES] = Object.keys(notification);
    const maxSize = this.runtime.config?.interpreter_max_size;
    return await interpreter.interpret(
      template,
      values,
      maxSize ? { maxSize } : undefined,
      this.runtime.config?.global_values
    );
  }
}

// Runnerty loads the class that the module exports: module.exports = mailNotifier.
export = mailNotifier;
