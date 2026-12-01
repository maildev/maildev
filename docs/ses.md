# Amazon SES API

MailDev accepts mail over SMTP, but applications built against the Amazon SES
SDKs send over HTTPS. MailDev emulates the SES send operations in both API
versions, so those applications can point at MailDev instead of AWS while
developing.

| Endpoint                             | API version | Purpose                       |
| ------------------------------------ | ----------- | ----------------------------- |
| `POST /ses` (and `POST /ses/`)       | SES v1      | Query protocol (`Action=...`) |
| `POST /ses/v2/email/outbound-emails` | SES v2      | REST/JSON `SendEmail`         |

Both accept a structured message (`SendEmail`) or a pre-built RFC 822 message
(`SendRawEmail` / `Content.Raw`).

Everything is mounted under `/ses` (or `<basePath>/ses` when MailDev runs under
a base path), so a single endpoint value configures the SDK. Unsupported
operations — configuration sets, templates, identity verification, receiving —
answer with the API version's error format instead of a generic 404.

Messages go through the same parse, attachment and storage path as mail
received over SMTP, so they appear in the inbox and web UI like any other
email. The `MessageId` in the response is the MailDev email ID.

## Pointing an SDK at MailDev

Use MailDev's web port plus `/ses` as the endpoint. By default credentials are
ignored, but the SDKs still require some, so any placeholder works. To make the
endpoint require a specific key, see [Credentials](#credentials).

> With `MAILDEV_SES_KEY_ID` and `MAILDEV_SES_ACCESS_KEY` set, use those values in
> the SDK client below instead of the placeholders.

### SES v1 (`@aws-sdk/client-ses`)

```js
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses'

const ses = new SESClient({
  endpoint: 'http://localhost:1080/ses',
  region: 'us-east-1',
  credentials: { accessKeyId: 'maildev', secretAccessKey: 'maildev' },
})

await ses.send(
  new SendEmailCommand({
    Source: 'sender@example.com',
    Destination: { ToAddresses: ['to@example.com'] },
    Message: {
      Subject: { Data: 'Hello from SES' },
      Body: { Text: { Data: 'This lands in MailDev' } },
    },
  })
)
```

### SES v2 (`@aws-sdk/client-sesv2`)

```js
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2'

const ses = new SESv2Client({
  endpoint: 'http://localhost:1080/ses',
  region: 'us-east-1',
  credentials: { accessKeyId: 'maildev', secretAccessKey: 'maildev' },
})

await ses.send(
  new SendEmailCommand({
    FromEmailAddress: 'sender@example.com',
    Destination: { ToAddresses: ['to@example.com'] },
    Content: {
      Simple: {
        Subject: { Data: 'Hello from SES v2' },
        Body: { Text: { Data: 'This lands in MailDev' } },
      },
    },
  })
)
```

### Raw messages

```js
// SES v1
await ses.send(
  new SendRawEmailCommand({
    Destinations: ['to@example.com'],
    RawMessage: { Data: Buffer.from(rawMimeMessage) },
  })
)

// SES v2
await ses.send(
  new SendEmailCommand({
    FromEmailAddress: 'sender@example.com',
    Destination: { ToAddresses: ['to@example.com'] },
    Content: { Raw: { Data: Buffer.from(rawMimeMessage) } },
  })
)
```

### Attachments

As in SES itself, attachments only travel inside a raw MIME message
(`SendRawEmail` on v1, `Content.Raw` on v2) — `SendEmail` / `Content.Simple` has
no attachment field. MailDev parses the MIME with the same pipeline as SMTP, so
the parts are stored and exposed like any mail received over SMTP:

```bash
curl -s "http://localhost:1080/api/email/$ID" | jq '.attachments'
curl -s -o hello.txt \
  "http://localhost:1080/api/email/$ID/attachment/$GENERATED_FILENAME"
```

Inline parts (`Content-Disposition: inline` plus a `Content-ID`) are stored as
attachments too, and MailDev rewrites their `cid:` references in the HTML to
data URIs so the preview renders without a second request.

### AWS CLI

`--no-sign-request` avoids needing credentials at all, since MailDev ignores
authentication.

```bash
# SES v1
aws ses send-email \
  --region us-east-1 \
  --endpoint-url http://localhost:1080/ses \
  --no-sign-request \
  --from 'Sender <sender@example.com>' \
  --destination '{"ToAddresses":["to@example.com"],"CcAddresses":["cc@example.com"],"BccAddresses":["bcc@example.com"]}' \
  --message '{"Subject":{"Data":"Hello from aws-cli"},"Body":{"Text":{"Data":"Text body"},"Html":{"Data":"<p>HTML body</p>"}}}'

# SES v2
aws sesv2 send-email \
  --region us-east-1 \
  --endpoint-url http://localhost:1080/ses \
  --no-sign-request \
  --from-email-address 'Sender <sender@example.com>' \
  --destination '{"ToAddresses":["to@example.com"],"BccAddresses":["bcc@example.com"]}' \
  --content '{"Simple":{"Subject":{"Data":"Hello from aws-cli"},"Body":{"Text":{"Data":"Text body"},"Html":{"Data":"<p>HTML body</p>"}}}}'
```

Expected output:

```json
{
  "MessageId": "po5rfusp"
}
```

For a raw message, base64 it into the JSON the CLI expects:

```bash
# SES v1
python3 -c 'import base64,json,sys;print(json.dumps({"Data": base64.b64encode(open(sys.argv[1],"rb").read()).decode()}))' \
  message.eml > raw-message.json

aws ses send-raw-email \
  --region us-east-1 \
  --endpoint-url http://localhost:1080/ses \
  --no-sign-request \
  --destinations to@example.com \
  --raw-message file://raw-message.json

# SES v2
python3 -c 'import base64,json,sys;print(json.dumps({"Raw":{"Data": base64.b64encode(open(sys.argv[1],"rb").read()).decode()}}))' \
  message.eml > raw-content.json

aws sesv2 send-email \
  --region us-east-1 \
  --endpoint-url http://localhost:1080/ses \
  --no-sign-request \
  --from-email-address sender@example.com \
  --destination '{"ToAddresses":["to@example.com"]}' \
  --content file://raw-content.json
```

`file://` is resolved relative to the current directory; on Windows use
`file://C:\path\to\raw-message.json`. If you prefer real-looking credentials,
set `AWS_ACCESS_KEY_ID=maildev` and `AWS_SECRET_ACCESS_KEY=maildev` instead of
passing `--no-sign-request`.

Check the inbox afterwards:

```bash
curl -s 'http://localhost:1080/api/email/summary?limit=5' \
  | jq '.items[] | {subject, from: .from[0].address}'
```

Or open <http://localhost:1080>.

### AWS profile

To avoid passing `--endpoint-url` on every command, add a profile to
`~/.aws/config`:

```ini
[profile maildev]
region = us-east-1
output = json
endpoint_url = http://localhost:1080/ses
```

and credentials in `~/.aws/credentials`:

```ini
[maildev]
aws_access_key_id = AKIAIOSFODNN7EXAMPLE
aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY
```

If MailDev runs with `MAILDEV_SES_KEY_ID` / `MAILDEV_SES_ACCESS_KEY`, put those
addresses here instead; the profile's key id is what MailDev checks.

Then the profile is all a command needs:

```bash
aws ses send-email \
  --profile maildev \
  --from sender@example.com \
  --to to@example.com \
  --subject 'Hello from aws-cli' \
  --text 'Text body'

aws sesv2 send-email \
  --profile maildev \
  --from-email-address sender@example.com \
  --destination '{"ToAddresses":["to@example.com"]}' \
  --content '{"Simple":{"Subject":{"Data":"Hello from aws-cli"},"Body":{"Text":{"Data":"Text body"}}}}'
```

`endpoint_url` applies to every service used with that profile, so keep the
`maildev` profile for MailDev only. When MailDev runs on another port, either
edit the profile or pass `--endpoint-url` explicitly.

### Verify with the AWS SDKs

`scripts/ses-check.mjs` sends messages through `@aws-sdk/client-ses` and
`@aws-sdk/client-sesv2`, including raw MIME and both error paths, then checks
that every message landed in the inbox:

```bash
pnpm ses-check                                              # http://localhost:1080/ses
MAILDEV_SES_ENDPOINT=http://localhost:12080/ses pnpm ses-check
```

When MailDev was started with SES credentials, export them too: the script
signs with `MAILDEV_SES_KEY_ID` / `MAILDEV_SES_ACCESS_KEY` and then also checks
that a different key id is rejected.

```bash
MAILDEV_SES_KEY_ID=AKIAIOSFODNN7EXAMPLE \
MAILDEV_SES_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY \
MAILDEV_SES_ENDPOINT=http://localhost:12080/ses \
pnpm ses-check
```

The script exits non-zero if any check fails, so it is also usable in CI.

## Credentials

By default the SES endpoints accept requests with any credentials (or none),
which keeps local development frictionless. Set both of these to require a
specific pair instead:

| Variable                 | Value                                   |
| ------------------------ | --------------------------------------- |
| `MAILDEV_SES_KEY_ID`     | Access key id the client signs with     |
| `MAILDEV_SES_ACCESS_KEY` | Secret access key the client signs with |

```bash
MAILDEV_SES_KEY_ID=AKIAIOSFODNN7EXAMPLE \
MAILDEV_SES_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY \
maildev
```

Requests signed with a different access key id are rejected with
`InvalidClientTokenId` (v1) or `UnrecognizedClientException` (v2), and unsigned
requests with `MissingAuthenticationToken` / `UnrecognizedClientException`.
MailDev checks the access key id only; the secret is what the client signs with,
and a local emulator has no reason to re-derive the signature.

The two variables must be set together. When `MAILDEV_OUTGOING_SECURE` is
enabled, their values must also use AWS's format — `AKIA` plus 16 uppercase
letters or digits for the key id, and 40 base64 characters for the secret — so
a realistic pair is used instead of `maildev`/`maildev`.

## Parameters

The subset of SES request parameters that MailDev reads.

### SES v1

`SendEmail`

- `Source` (required) — `address@example.com` or `Name <address@example.com>`
- `Destination.ToAddresses.member.N`, `Destination.CcAddresses.member.N`,
  `Destination.BccAddresses.member.N` (at least one recipient total)
- `Message.Subject.Data` (required)
- `Message.Body.Text.Data` and/or `Message.Body.Html.Data` (at least one)
- `ReplyToAddresses.member.N`, `ReturnPath` (optional)

`SendRawEmail`

- `RawMessage.Data` (required) — base64 encoded RFC 822 message
- `Destinations.member.N` (optional; falls back to the message's `To`, `Cc`
  and `Bcc` headers)
- `Source` (optional; falls back to the message's `From` header)

### SES v2

`SendEmail` with `Content.Simple`

- `FromEmailAddress` (required)
- `Destination.ToAddresses`, `Destination.CcAddresses`,
  `Destination.BccAddresses` (at least one recipient total)
- `Content.Simple.Subject.Data` (required)
- `Content.Simple.Body.Text.Data` and/or `Content.Simple.Body.Html.Data` (at
  least one)
- `Content.Simple.Headers` (optional; e.g. `List-Unsubscribe`)
- `ReplyToAddresses` (optional)

`SendEmail` with `Content.Raw`

- `Content.Raw.Data` (required) — base64 encoded RFC 822 message
- `Destination.*` (optional; falls back to the message's headers)
- `FromEmailAddress` (optional; falls back to the message's `From` header)

When both a text and an HTML body are provided, the message is composed as
`multipart/alternative`. Raw messages are stored byte for byte, so the `.eml`
matches exactly what the application sent.

## Errors

- **SES v1** returns the `<ErrorResponse>` XML document with a 4xx/5xx status,
  e.g. `<Code>InvalidParameterValue</Code>` for a missing sender or recipient.
- **SES v2** returns JSON with the code in the `x-amzn-errortype` header, e.g.
  `BadRequestException` with `{"message": "..."}`.

When MailDev runs in storage-only mode (no SMTP server), the endpoints answer
`503` instead of storing anything.

## Not supported

- Configuration sets
- Templates (`Content.Template`)
- Bulk sending (`SendBulkEmail`)
- Identity / DKIM / address verification
- Receiving mail through SES
