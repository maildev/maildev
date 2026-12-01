---
'@maildev/api': minor
'@maildev/smtp': minor
---

Accept Amazon SES `SendEmail` and `SendRawEmail` over both API versions

Applications built against the Amazon SES SDKs can now point their endpoint at
MailDev instead of AWS. All SES routes live under `<basePath>/ses`:

- `POST /ses` — SES v1 Query API, form-encoded `SendEmail` / `SendRawEmail`,
  answered with the XML the v1 SDKs expect.
- `POST /ses/v2/email/outbound-emails` — SES v2 REST API, JSON `SendEmail`
  with either `Content.Simple` or `Content.Raw`, answered with
  `{ "MessageId": ... }`.

Unsupported operations under the same mount point answer in the caller's
format (`InvalidAction` XML or a JSON `BadRequestException`) rather than a
generic 404.

By default any (or no) credentials are accepted. Setting both
`MAILDEV_SES_KEY_ID` and `MAILDEV_SES_ACCESS_KEY` makes the endpoints require
requests signed with that access key id, so a shared MailDev cannot be used with
unrelated credentials.

Both versions feed `SMTPServer.receiveEmail()`, a new public entry point that
runs a message from any transport through the existing parse, attachment and
storage pipeline — so SES messages appear in the inbox and web UI exactly like
SMTP mail, fire the `new` event, and participate in auto-relay.
