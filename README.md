<p align="center">
  <a href="http://runnerty.io">
    <img height="257" src="https://runnerty.io/assets/header/logo-stroked.png">
  </a>
  <p align="center">Smart Processes Management</p>
</p>

[![NPM version][npm-image]][npm-url] [![Downloads][downloads-image]][npm-url] [![Dependency Status][david-badge]][david-badge-url]
<a href="#badge">
<img alt="code style: prettier" src="https://img.shields.io/badge/code_style-prettier-ff69b4.svg">
</a>

# Mail notifier for [Runnerty]:

Email notification module with templates.

### Installation:

Through NPM. While Runnerty 4 is a prerelease, the version of the module for it is published with the tag `next`:

```bash
npm i @runnerty/notifier-mail@next
```

You can also add modules to your project with the CLI of [runnerty] 4:

```bash
npx runnerty@next add @runnerty/notifier-mail@next
```

This command installs the module in your project, adds example configuration in your [config.json] and creates an example plan of use.

If you have installed [runnerty] globally (`npm i -g runnerty@next`) you can include the module with this command:

```bash
runnerty add @runnerty/notifier-mail@next
```

### Configuration sample:

Add in [config.json]:

```json
{
  "notifiers": [
    {
      "id": "mail_default",
      "type": "@runnerty-notifier-mail",
      "disable": false,
      "from": "Runnerty <my@mail.com>",
      "transport": "smtps://my%40mail.com:mypass@smtp.mail.com/?pool=true",
      "templateDir": "/etc/runnerty/templates",
      "template": "alerts",
      "to": ["to@mail.com"]
    }
  ]
}
```

```json
{
  "notifiers": [
    {
      "id": "mail_default",
      "type": "@runnerty-notifier-mail",
      "disable": false,
      "from": "Runnerty <my@mail.com>",
      "to": ["NAME <to@mail.com>"],
      "transport": {
        "host": "smtp.mailhost.com",
        "port": 465,
        "secure": true,
        "auth": {
          "user": "USER_SAMPLE",
          "pass": "PASS_SAMPLE"
        }
      },
      "templateDir": "templates",
      "template": "template_one",
      "attachments": [
        {
          "filename": "runnerty.png",
          "path": "templates/imgs/runnerty.png",
          "cid": "cid_img_sample@runnerty.png"
        }
      ],
      "maxConcurrents": 2,
      "minInterval": 25
    }
  ]
}
```

To use AWS SES [transport] (with its API v2: the IAM policy needs the action `ses:SendEmail`; the names of the fields of SendRawEmail, as `Tags`, are also understood):

```json
{
  "notifiers": [
    {
      "id": "mail_aws_ses_role",
      "type": "@runnerty-notifier-mail",
      "from": "Runnerty <hello@runnerty.io>",
      "to": ["Support <support@mail.com>"],
      "transport": {
        "service": "SES",
        "region": "us-east-1",
        "ses": {
          "EmailTags": [
            {
              "Name": "tag_name",
              "Value": "tag_value"
            }
          ]
        }
      },
      "templateDir": "templates",
      "template": "mail-notification"
    }
  ]
}
```

`ses` is optional: the extra fields of SendEmail (SESv2), as `EmailTags`.

### Plan sample:

Add in [plan.json]:

```json
{
  "notifications": {
    "on_fail": [
      {
        "id": "mail_error",
        "subject": "ERROR - PROCESS @GV(PROCESS_ID) CHAIN @GV(CHAIN_ID)",
        "message": "CMD:<br> @HTMLESCAPE(@GV(PROCESS_EXEC_COMMAND_EXECUTED))<br>ERROR:<br>@HTMLESCAPE(@GV(PROCESS_EXEC_ERR_OUTPUT))"
      }
    ]
  }
}
```

### Values in the mail:

The subject and the message of the notification are interpreted with the values of the event that is notified (`@GV(PROCESS_ID)`, `@GV(CHAIN_ID)`, `@GV(PROCESS_EXEC_ERR_OUTPUT)`...).

The templates of the mail (`html.html` and `text.txt` in the folder `templateDir`/`template`) are interpreted afterwards, and they only see the notification and the config of its notifier: `@GV(subject)`, `@GV(message)`, `@GV(from)`, `@GV(to)`... and the global values. **A template does not see the values of the event**: `@GV(PROCESS_ID)` in a template is empty. Write those values in the subject or in the message of the notification (or in another param of it, which the template reads by its name).

The message is written in the HTML of the mail as it is, so that it can have HTML of its own (the `<br>` of the sample). The outputs of a process are written as they are too: if they have HTML in them, the mail shows that HTML (an image that is loaded, a link, a broken layout). That is why the sample writes them with `@HTMLESCAPE`, which turns `&`, `<`, `>` and the quotes into HTML entities. The notifier does not render EJS (`ejsRender` is a param of the mail executor, not of this notifier).

### Who receives the mail:

`to`, `cc` and `bcc` are a list of addresses or a text with one or more of them (`"one@mail.com, other@mail.com"`). They can be written in the config of the notifier, for every notification, and in each notification: **the notification wins**, param by param, over the config of the notifier (with Runnerty 4; in version 3 the config replaced them). A notification that must go to other people writes its own `to`:

```json
{
  "notifications": {
    "on_fail": [
      {
        "id": "mail_error",
        "to": ["team@mail.com"],
        "subject": "ERROR - PROCESS @GV(PROCESS_ID) CHAIN @GV(CHAIN_ID)",
        "message": "ERROR:<br>@HTMLESCAPE(@GV(PROCESS_EXEC_ERR_OUTPUT))"
      }
    ]
  }
}
```

With the SES transport, `ses` (in the config of the notifier, or in a notification, which wins over the config) gives more fields of `SendEmail` for the mail, over the ones of `transport.ses`.

[runnerty]: https://www.runnerty.io
[downloads-image]: https://img.shields.io/npm/dm/@runnerty/notifier-mail.svg
[npm-url]: https://www.npmjs.com/package/@runnerty/notifier-mail
[npm-image]: https://img.shields.io/npm/v/@runnerty/notifier-mail.svg
[david-badge]: https://david-dm.org/runnerty/notifier-mail.svg
[david-badge-url]: https://david-dm.org/runnerty/notifier-mail
[config.json]: http://docs.runnerty.io/config/
[plan.json]: http://docs.runnerty.io/plan/
[transport]: https://nodemailer.com/transports/ses/
