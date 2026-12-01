#!/usr/bin/env node
/**
 * MailDev - ses-check.mjs -- end-to-end check of the SES emulation
 *
 * Sends messages through the real AWS SDKs (SES v1 and SES v2) to a running
 * MailDev, then verifies that each one landed in the inbox via the REST API.
 *
 *   node scripts/ses-check.mjs
 *   node scripts/ses-check.mjs http://localhost:12080/ses
 *   MAILDEV_SES_ENDPOINT=http://localhost:12080/ses node scripts/ses-check.mjs
 *   MAILDEV_SES_KEY_ID=... MAILDEV_SES_ACCESS_KEY=... node scripts/ses-check.mjs
 *
 * Set MAILDEV_SES_KEY_ID / MAILDEV_SES_ACCESS_KEY to the credentials MailDev was
 * started with; the script then also checks that other credentials are rejected.
 *
 * Exit code is non-zero when any check fails, so it can also run in CI.
 */
import {
  SESClient,
  SendEmailCommand as SendEmailV1Command,
  SendRawEmailCommand as SendRawEmailV1Command,
} from '@aws-sdk/client-ses'
import { SESv2Client, SendEmailCommand as SendEmailV2Command } from '@aws-sdk/client-sesv2'

const ENDPOINT = (
  process.env.MAILDEV_SES_ENDPOINT ??
  process.argv[2] ??
  'http://localhost:1080/ses'
).replace(/\/+$/, '')

// The REST API lives at the same origin, without the /ses mount point.
const API_URL = ENDPOINT.replace(/\/ses$/, '')
const REGION = 'us-east-1'
// MailDev accepts any credentials unless it was started with
// MAILDEV_SES_KEY_ID / MAILDEV_SES_ACCESS_KEY. Point the script at the same
// values to exercise the credential check; otherwise fall back to an AWS-format
// pair so the SDKs sign requests exactly like they would against real SES.
const credentials = {
  accessKeyId:
    process.env.MAILDEV_SES_KEY_ID ?? process.env.AWS_ACCESS_KEY_ID ?? 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey:
    process.env.MAILDEV_SES_ACCESS_KEY ??
    process.env.AWS_SECRET_ACCESS_KEY ??
    'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
}
const credentialsConfigured = Boolean(
  process.env.MAILDEV_SES_KEY_ID ?? process.env.MAILDEV_SES_ACCESS_KEY
)
const clientOptions = { region: REGION, endpoint: ENDPOINT, credentials }

const ses = new SESClient(clientOptions)
const sesv2 = new SESv2Client(clientOptions)

const FROM = 'ses-check@example.com'
const TO = 'inbox@example.com'
const runId = Date.now().toString(36)
const subject = (label) => `[ses-check ${runId}] ${label}`

const results = []

function pass(name, detail) {
  results.push({ ok: true, name, detail })
  console.log(`  \u2713 ${name}${detail ? ` \u2014 ${detail}` : ''}`)
}

function fail(name, error) {
  const message = error instanceof Error ? error.message : String(error)
  results.push({ ok: false, name, detail: message })
  console.log(`  \u2717 ${name} \u2014 ${message}`)
}

/** Run a send, require a MessageId, and return it */
async function send(name, fn) {
  try {
    const response = await fn()
    const id = response.MessageId
    if (!id) throw new Error(`no MessageId in response: ${JSON.stringify(response)}`)
    pass(name, `MessageId=${id}`)
    return id
  } catch (error) {
    fail(name, error)
    return undefined
  }
}

/** Run a send that must be rejected with the given SES error code */
async function expectError(name, expectedName, fn) {
  try {
    await fn()
    fail(name, new Error(`expected ${expectedName}, but the request succeeded`))
  } catch (error) {
    const actual = error?.name ?? error?.Code ?? 'UnknownError'
    if (actual === expectedName) {
      pass(name, actual)
    } else {
      fail(name, new Error(`expected ${expectedName}, got ${actual}: ${error?.message}`))
    }
  }
}

function rawMime(id, subjectLine) {
  return [
    `From: ${FROM}`,
    `To: ${TO}`,
    `Subject: ${subjectLine}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${id}@example.com>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    'Raw MIME body sent through the SES emulation.',
    '',
  ].join('\r\n')
}

async function api(path) {
  const response = await fetch(`${API_URL}${path}`)
  if (!response.ok) {
    throw new Error(`GET ${path} returned ${response.status}`)
  }
  return response.json()
}

const ATTACHMENT_TEXT = 'hello attachment\n'
// 1x1 transparent PNG
const INLINE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** Raw MIME message with a downloadable attachment (multipart/mixed) */
function mimeWithAttachment(subjectLine) {
  return [
    `From: ${FROM}`,
    `To: ${TO}`,
    `Subject: ${subjectLine}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="SES-CHECK-BOUNDARY"',
    '',
    '--SES-CHECK-BOUNDARY',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    'Body with an attachment.',
    '',
    '--SES-CHECK-BOUNDARY',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Disposition: attachment; filename="hello.txt"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(ATTACHMENT_TEXT).toString('base64'),
    '',
    '--SES-CHECK-BOUNDARY--',
    '',
  ].join('\r\n')
}

/** Raw MIME message with an inline image referenced from the HTML (multipart/related) */
function mimeWithInlineImage(subjectLine) {
  return [
    `From: ${FROM}`,
    `To: ${TO}`,
    `Subject: ${subjectLine}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/related; boundary="SES-CHECK-BOUNDARY"',
    '',
    '--SES-CHECK-BOUNDARY',
    'Content-Type: text/html; charset=UTF-8',
    '',
    '<p>Inline image: <img src="cid:pixel@maildev" alt="pixel"></p>',
    '',
    '--SES-CHECK-BOUNDARY',
    'Content-Type: image/png; name="pixel.png"',
    'Content-Disposition: inline; filename="pixel.png"',
    'Content-ID: <pixel@maildev>',
    'Content-Transfer-Encoding: base64',
    '',
    INLINE_PNG.toString('base64'),
    '',
    '--SES-CHECK-BOUNDARY--',
    '',
  ].join('\r\n')
}

/** Verify a stored email exposes the expected attachment and serves its bytes */
async function verifyAttachment(label, id, expectation) {
  const name = `attachment: ${label}`
  if (!id) {
    fail(name, new Error('skipped, the send did not return a MessageId'))
    return
  }
  try {
    const email = await api(`/api/email/${id}`)
    const stored = email.attachments?.[0]
    if (!stored) throw new Error('the stored email has no attachments')

    for (const key of ['filename', 'contentType', 'contentDisposition', 'contentId']) {
      const expected = expectation[key]
      if (expected !== undefined && stored[key] !== expected) {
        throw new Error(
          `${key} is ${JSON.stringify(stored[key])}, expected ${JSON.stringify(expected)}`
        )
      }
    }

    const response = await fetch(
      `${API_URL}/api/email/${id}/attachment/${encodeURIComponent(stored.generatedFileName)}`
    )
    if (!response.ok) {
      throw new Error(`attachment download returned ${response.status}`)
    }
    const downloaded = Buffer.from(await response.arrayBuffer())
    if (!downloaded.equals(expectation.bytes)) {
      throw new Error(
        `downloaded ${downloaded.length} bytes that do not match the part that was sent`
      )
    }

    pass(name, `${stored.filename} ${stored.contentDisposition} ${downloaded.length}B`)
  } catch (error) {
    fail(name, error)
  }
}

/** Verify a MessageId resolves to a stored email with the expected subject */
async function verifyStored(label, id) {
  const name = `stored: ${label}`
  if (!id) {
    fail(name, new Error('skipped, the send did not return a MessageId'))
    return
  }
  try {
    const email = await api(`/api/email/${id}`)
    const expected = subject(label)
    if (email.subject !== expected) {
      throw new Error(
        `subject is ${JSON.stringify(email.subject)}, expected ${JSON.stringify(expected)}`
      )
    }
    pass(name, `subject=${JSON.stringify(email.subject)}`)
  } catch (error) {
    fail(name, error)
  }
}

console.log(`MailDev SES check \u2192 ${ENDPOINT}\n`)

// Fail early with a clear message when nothing is listening, instead of
// letting the SDKs report confusing protocol errors.
try {
  const response = await fetch(`${API_URL}/api/healthz`)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
} catch (error) {
  console.error(
    `No MailDev API at ${API_URL} (${error.message}).\n` +
      'Start it with `pnpm dev`, or point MAILDEV_SES_ENDPOINT at the running instance.'
  )
  process.exit(1)
}

// --- SES v1 --------------------------------------------------------------
console.log('SES v1 (Query API)')
const v1SimpleId = await send('SendEmail', () =>
  ses.send(
    new SendEmailV1Command({
      Source: FROM,
      Destination: { ToAddresses: [TO] },
      Message: {
        Subject: { Data: subject('v1-simple') },
        Body: {
          Text: { Data: 'Sent with @aws-sdk/client-ses.' },
          Html: { Data: '<p>Sent with <code>@aws-sdk/client-ses</code>.</p>' },
        },
      },
    })
  )
)

const v1RawId = await send('SendRawEmail', () =>
  ses.send(
    new SendRawEmailV1Command({
      Source: FROM,
      Destinations: [TO],
      RawMessage: { Data: Buffer.from(rawMime(`v1-${runId}`, subject('v1-raw'))) },
    })
  )
)

const v1AttachmentId = await send('SendRawEmail (attachment)', () =>
  ses.send(
    new SendRawEmailV1Command({
      Source: FROM,
      Destinations: [TO],
      RawMessage: { Data: Buffer.from(mimeWithAttachment(subject('v1-attachment'))) },
    })
  )
)

await expectError('validation error', 'InvalidParameterValue', () =>
  ses.send(
    new SendEmailV1Command({
      Source: FROM,
      Destination: { ToAddresses: [TO] },
      Message: { Subject: { Data: subject('v1-no-body') }, Body: {} },
    })
  )
)

// --- SES v2 --------------------------------------------------------------
console.log('\nSES v2 (REST JSON API)')
const v2SimpleId = await send('SendEmail (Simple)', () =>
  sesv2.send(
    new SendEmailV2Command({
      FromEmailAddress: FROM,
      Destination: { ToAddresses: [TO] },
      Content: {
        Simple: {
          Subject: { Data: subject('v2-simple') },
          Body: {
            Text: { Data: 'Sent with @aws-sdk/client-sesv2.' },
            Html: { Data: '<p>Sent with <code>@aws-sdk/client-sesv2</code>.</p>' },
          },
          Headers: [{ Name: 'X-SES-Check', Value: runId }],
        },
      },
    })
  )
)

const v2RawId = await send('SendEmail (Raw)', () =>
  sesv2.send(
    new SendEmailV2Command({
      FromEmailAddress: FROM,
      Destination: { ToAddresses: [TO] },
      Content: { Raw: { Data: Buffer.from(rawMime(`v2-${runId}`, subject('v2-raw'))) } },
    })
  )
)

const v2InlineId = await send('SendEmail (Raw, inline image)', () =>
  sesv2.send(
    new SendEmailV2Command({
      FromEmailAddress: FROM,
      Destination: { ToAddresses: [TO] },
      Content: { Raw: { Data: Buffer.from(mimeWithInlineImage(subject('v2-inline'))) } },
    })
  )
)

await expectError('validation error', 'BadRequestException', () =>
  sesv2.send(
    new SendEmailV2Command({
      FromEmailAddress: FROM,
      Destination: { ToAddresses: [TO] },
      Content: { Simple: { Subject: { Data: subject('v2-no-body') }, Body: {} } },
    })
  )
)

// --- SES credentials -----------------------------------------------------
console.log('\nSES credentials')
if (credentialsConfigured) {
  const wrongCredentials = {
    accessKeyId: 'AKIAZZZZZZZZZZZZZZZZ',
    secretAccessKey: credentials.secretAccessKey,
  }
  const wrongV1 = new SESClient({ ...clientOptions, credentials: wrongCredentials })
  const wrongV2 = new SESv2Client({ ...clientOptions, credentials: wrongCredentials })

  await expectError('v1 rejects a different access key id', 'InvalidClientTokenId', () =>
    wrongV1.send(
      new SendEmailV1Command({
        Source: FROM,
        Destination: { ToAddresses: [TO] },
        Message: {
          Subject: { Data: subject('v1-wrong-key') },
          Body: { Text: { Data: 'should not be delivered' } },
        },
      })
    )
  )

  await expectError('v2 rejects a different access key id', 'UnrecognizedClientException', () =>
    wrongV2.send(
      new SendEmailV2Command({
        FromEmailAddress: FROM,
        Destination: { ToAddresses: [TO] },
        Content: {
          Simple: {
            Subject: { Data: subject('v2-wrong-key') },
            Body: { Text: { Data: 'should not be delivered' } },
          },
        },
      })
    )
  )
} else {
  console.log('  - skipped (set MAILDEV_SES_KEY_ID/MAILDEV_SES_ACCESS_KEY to check)')
}

// --- MailDev storage -----------------------------------------------------
console.log('\nMailDev storage')
await verifyStored('v1-simple', v1SimpleId)
await verifyStored('v1-raw', v1RawId)
await verifyStored('v1-attachment', v1AttachmentId)
await verifyStored('v2-simple', v2SimpleId)
await verifyStored('v2-raw', v2RawId)
await verifyStored('v2-inline', v2InlineId)

await verifyAttachment('v1 attachment', v1AttachmentId, {
  filename: 'hello.txt',
  contentType: 'text/plain',
  contentDisposition: 'attachment',
  bytes: Buffer.from(ATTACHMENT_TEXT),
})

await verifyAttachment('v2 inline image', v2InlineId, {
  filename: 'pixel.png',
  contentType: 'image/png',
  contentDisposition: 'inline',
  contentId: 'pixel@maildev',
  bytes: INLINE_PNG,
})

if (v2SimpleId) {
  try {
    const email = await api(`/api/email/${v2SimpleId}`)
    const value = email.headers?.['x-ses-check']
    if (value !== runId) {
      throw new Error(`x-ses-check is ${JSON.stringify(value)}, expected ${JSON.stringify(runId)}`)
    }
    pass('v2 Simple custom header', 'x-ses-check')
  } catch (error) {
    fail('v2 Simple custom header', error)
  }
}

// --- Summary -------------------------------------------------------------
const failures = results.filter((result) => !result.ok)
console.log(
  `\n${results.length - failures.length}/${results.length} checks passed` +
    (failures.length ? ` \u2014 ${failures.length} FAILED` : '')
)

if (!failures.length) {
  console.log(`Inbox: ${API_URL}/#/email`)
  process.exit(0)
}

for (const failure of failures) {
  console.error(`- ${failure.name}: ${failure.detail}`)
}
process.exit(1)
