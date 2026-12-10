# @runnerty/notifier-mail changelog

## 4.0.0-alpha.0 (unreleased)

Version for Runnerty 4.

- **`@runnerty/module-core` 4** (interpreter 4): the notifications and the templates are interpreted with `@runnerty/interpreter-core` 4 (through module-core: `Notifier.paramsReplace`, with the `general.interpreter_max_size` of Runnerty, which it read at the root of the config, where it never is). The expressions keep their meaning. What comes from outside the plan (the output of a process, for example) is data: it reaches the mail as it is, without being interpreted.
- **Written in TypeScript.** The package is compiled to CommonJS (`dist/`) and published with its declarations. It needs Runnerty 4, which loads a module by the `main` of its package.
- It has tests now (`npm test`), with an SMTP server in the test and a fake of the SES client.
- **Dependencies**: nodemailer 10.6.6 or later (was 6), `@aws-sdk/client-sesv2` 3.1188 (replaces `@aws-sdk/client-ses`, which nodemailer no longer uses). `@aws-sdk/credential-provider-node` is no longer a dependency: the SES client finds the credentials in the same way by itself (the environment, the shared files, the role of the instance or of the task...).

### Breaking changes

- **SES is used through its API v2 (`SendEmail` of SESv2), as nodemailer 7 and newer do.** The config does not change (`"transport": { "service": "SES", "region": ... }`), but:
  - the IAM policy of who sends needs the action `ses:SendEmail` (with the API v1 it was `ses:SendRawEmail`);
  - the extra fields of `transport.ses` are the ones of [SendEmail of SESv2](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html). The names of SendRawEmail are still understood and translated: `Tags` → `EmailTags`, `FromArn` and `SourceArn` → `FromEmailAddressIdentityArn`, `ReturnPathArn` → `FeedbackForwardingEmailAddressIdentityArn`, `Source` → `FromEmailAddress` and `Destinations` → `Destination.ToAddresses` (`ConfigurationSetName` is the same).
- **Node.js 24.15.0 or later** (`^24.15.0 || >=26.0.0`), as Runnerty 4 (nodemailer 10 needs 20): the package declares it in `engines`.
- **The `to`, `cc`, `bcc` (and every other param) of a notification win over the config of the notifier** (`@runnerty/module-core` 4): the config replaced them, so a notifier with `to` in its config sent every notification there. If a notifier's config was meant to impose who receives the mails, remove `to` from those notifications.
- Remote attachments (`path` or `href` with an `https://` URL) check the certificate of the server (nodemailer 9). Add `"tls": { "rejectUnauthorized": false }` to the attachment for a server with a certificate that is not valid.

### Bug fixes

- **A mail that cannot be sent is logged as an error.** The error was given to the notifier without saying that it was one, so nothing was logged; and it was written as `JSON.stringify` of the error, which loses its message.
- **A template that cannot be read, or SES without a `region`, no longer leave an unhandled promise rejection** (which can stop Node.js): they are logged as errors.
- **`disable: true` works.** It failed with `this.logger is not a function`.
- **`maxConcurrents` applies, and `minInterval` counts from the end of the previous mail.** The notifier said that a mail was sent as soon as it started sending it, so the queue did not wait for it.
- **Data is not interpreted twice.** The subject and the message were interpreted with the values of the event, and interpreted again in the template: an output of a process with `@ENV(...)` or `@GV(...)` in it was evaluated in the mail.
- **A pooled transport (`?pool=true` in the URL of the transport, or `"pool": true`) is closed when the mail is sent.** Each notification left its connections to the SMTP server open.
- The example config (`scaffold/config.json`) had a notifier with the type of the executor.
- **The `ses` fields of a notification are sent also when the config has no `transport.ses`.** They were ignored without it.
- **schema.json**: `to` can be a text, as the notifier takes it (the plan or the config was refused), and `cc` and `bcc` are described, in the notification and in the config.
- **schema.json**: `ses` (more fields of `SendEmail` for the mail, with the SES transport) is in the notification and in the config, as the README says. Being an object is checked: a text is refused.
- The example config (`scaffold/config.json`) had `"ejsRender": true` in its three notifiers: the notifier does not render EJS (it is a param of the mail executor), so it did nothing. The user of its transport URL was `my%mailsender.com`, which is not a valid URL: an `@` is written `%40`.
- README: the sample writes the outputs of the process with `@HTMLESCAPE` in the message, which goes to the HTML of the mail as it is; the templates only see the notification (`@GV(subject)`, `@GV(message)`...), not the values of the event; the `to` of a notification wins over the one in the config of the notifier.
- **The README installs the version for Runnerty 4.** It said `npm i @runnerty/notifier-mail` and `npx runnerty add @runnerty/notifier-mail`, which install the version for Runnerty 3 while Runnerty 4 is a prerelease (its modules are published with the tag `next`, and `npx runnerty` ran Runnerty 3): it says `@next` now, with the CLI of Runnerty 4 (`npx runnerty@next add`).
- **The samples use addresses and servers of `example.com`.** The README and the sample config of `runnerty add` named domains that exist and are of someone else (`mycc@mail.com` in `bcc`, `my@mailsender.com`, `smtp.host.com`, `to@mail.com`): a notifier made from the sample with a transport that works sent a copy of every notification to `mycc@mail.com`.
