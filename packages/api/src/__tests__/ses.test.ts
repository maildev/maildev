import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { APIServer, createAPIServer } from '../server.js'
import { MemoryStorage, type Email } from '@maildev/core'
import { SMTPServer } from '@maildev/smtp'

describe('SES API emulation', () => {
  let api: APIServer
  let storage: MemoryStorage
  let smtp: SMTPServer
  let mailDir: string

  beforeEach(async () => {
    mailDir = await mkdtemp(join(tmpdir(), 'maildev-ses-'))
    storage = new MemoryStorage()
    await storage.initialize()

    smtp = new SMTPServer({ storage, mailDir, port: 0, host: '127.0.0.1' })
    await smtp.start()

    api = createAPIServer({ storage, smtp, port: 0 })
    await api.start()
  })

  afterEach(async () => {
    await api.stop()
    await smtp.stop()
    await storage.close()
    await rm(mailDir, { recursive: true, force: true })
  })

  /** POST a form-encoded SES v1 request to the SES mount point */
  function sendV1(params: Record<string, string>) {
    return api.server.inject({
      method: 'POST',
      url: '/ses/',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams(params).toString(),
    })
  }

  /** POST a JSON SES v2 `SendEmail` request */
  function sendV2(body: unknown) {
    return api.server.inject({
      method: 'POST',
      url: '/ses/v2/email/outbound-emails',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(body),
    })
  }

  /** All stored emails, oldest first */
  async function storedEmails(): Promise<Email[]> {
    return storage.getAll()
  }

  /** Restart the API server with optional SES credentials */
  async function restartAPI(ses?: {
    credentials: { keyId: string; accessKey: string }
  }): Promise<void> {
    await api.stop()
    api = createAPIServer({ storage, smtp, port: 0, ...(ses ? { ses } : {}) })
    await api.start()
  }

  describe('SES v1 SendEmail', () => {
    it('stores a text message and returns the SES XML response', async () => {
      const response = await sendV1({
        Action: 'SendEmail',
        Version: '2010-12-01',
        Source: 'Sender <sender@example.com>',
        'Destination.ToAddresses.member.1': 'to@example.com',
        'Message.Subject.Data': 'Hello from SES',
        'Message.Body.Text.Data': 'Plain text body',
      })

      expect(response.statusCode).toBe(200)
      expect(response.headers['content-type']).toContain('text/xml')
      expect(response.body).toContain('<SendEmailResponse')
      expect(response.body).toMatch(/<MessageId>[^<]+<\/MessageId>/)
      expect(response.headers['x-amzn-requestid']).toBeTruthy()

      const emails = await storedEmails()
      expect(emails).toHaveLength(1)

      const email = emails[0]!
      expect(email.subject).toBe('Hello from SES')
      expect(email.from?.[0]?.address).toBe('sender@example.com')
      expect(email.to?.[0]?.address).toBe('to@example.com')
      expect(email.text?.trim()).toBe('Plain text body')
      expect(email.envelope.from.address).toBe('sender@example.com')
      expect(email.envelope.to[0]?.address).toBe('to@example.com')
    })

    it('composes multipart/alternative when both bodies are given', async () => {
      const response = await sendV1({
        Action: 'SendEmail',
        Source: 'sender@example.com',
        'Destination.ToAddresses.member.1': 'to@example.com',
        'Destination.CcAddresses.member.1': 'cc@example.com',
        'Message.Subject.Data': 'Both bodies',
        'Message.Body.Text.Data': 'text version',
        'Message.Body.Html.Data': '<p>html version</p>',
      })

      expect(response.statusCode).toBe(200)

      const email = (await storedEmails())[0]!
      expect(email.text?.trim()).toBe('text version')
      expect(email.html).toContain('html version')
      expect(email.cc?.[0]?.address).toBe('cc@example.com')
    })

    it('records envelope-only recipients as BCC', async () => {
      const response = await sendV1({
        Action: 'SendEmail',
        Source: 'sender@example.com',
        'Destination.ToAddresses.member.1': 'to@example.com',
        'Destination.BccAddresses.member.1': 'secret@example.com',
        'Message.Subject.Data': 'Hidden recipient',
        'Message.Body.Text.Data': 'body',
      })

      expect(response.statusCode).toBe(200)

      const email = (await storedEmails())[0]!
      expect(email.envelope.to.map((address) => address.address)).toContain('secret@example.com')
      expect(email.calculatedBcc?.map((address) => address.address)).toContain('secret@example.com')
    })

    it('rejects requests without a sender', async () => {
      const response = await sendV1({
        Action: 'SendEmail',
        'Destination.ToAddresses.member.1': 'to@example.com',
        'Message.Subject.Data': 'No sender',
        'Message.Body.Text.Data': 'body',
      })

      expect(response.statusCode).toBe(400)
      expect(response.body).toContain('<Code>InvalidParameterValue</Code>')
      expect(await storedEmails()).toHaveLength(0)
    })

    it('rejects requests without recipients', async () => {
      const response = await sendV1({
        Action: 'SendEmail',
        Source: 'sender@example.com',
        'Message.Subject.Data': 'No recipient',
        'Message.Body.Text.Data': 'body',
      })

      expect(response.statusCode).toBe(400)
      expect(response.body).toContain('<Code>InvalidParameterValue</Code>')
    })

    it('rejects requests without a body', async () => {
      const response = await sendV1({
        Action: 'SendEmail',
        Source: 'sender@example.com',
        'Destination.ToAddresses.member.1': 'to@example.com',
        'Message.Subject.Data': 'No body',
      })

      expect(response.statusCode).toBe(400)
      expect(response.body).toContain('<Code>InvalidParameterValue</Code>')
    })

    it('keeps non-ASCII subjects intact', async () => {
      const response = await sendV1({
        Action: 'SendEmail',
        Source: 'sender@example.com',
        'Destination.ToAddresses.member.1': 'to@example.com',
        'Message.Subject.Data': 'Héllo wörld ✓',
        'Message.Body.Text.Data': 'body',
      })

      expect(response.statusCode).toBe(200)
      expect((await storedEmails())[0]!.subject).toBe('Héllo wörld ✓')
    })
  })

  describe('SES v1 SendRawEmail', () => {
    const rawMessage = [
      'From: raw@example.com',
      'To: to@example.com',
      'Subject: Raw message',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      '',
      'Raw body',
      '',
    ].join('\r\n')

    it('stores a base64 raw message', async () => {
      const response = await sendV1({
        Action: 'SendRawEmail',
        Source: 'raw@example.com',
        'Destinations.member.1': 'to@example.com',
        'RawMessage.Data': Buffer.from(rawMessage).toString('base64'),
      })

      expect(response.statusCode).toBe(200)
      expect(response.body).toContain('<SendRawEmailResponse')

      const emails = await storedEmails()
      expect(emails).toHaveLength(1)
      expect(emails[0]!.subject).toBe('Raw message')
      expect(emails[0]!.text?.trim()).toBe('Raw body')
      expect(emails[0]!.from?.[0]?.address).toBe('raw@example.com')
    })

    it('stores attachments from a multipart raw message', async () => {
      const attachment = 'hello attachment\n'
      const raw = [
        'From: raw@example.com',
        'To: to@example.com',
        'Subject: Raw with attachment',
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary="SES-BOUNDARY"',
        '',
        '--SES-BOUNDARY',
        'Content-Type: text/plain; charset=UTF-8',
        '',
        'Body with an attachment',
        '',
        '--SES-BOUNDARY',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Disposition: attachment; filename="hello.txt"',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from(attachment).toString('base64'),
        '',
        '--SES-BOUNDARY--',
        '',
      ].join('\r\n')

      const response = await sendV1({
        Action: 'SendRawEmail',
        Source: 'raw@example.com',
        'Destinations.member.1': 'to@example.com',
        'RawMessage.Data': Buffer.from(raw).toString('base64'),
      })

      expect(response.statusCode).toBe(200)

      const email = (await storedEmails())[0]!
      expect(email.text?.trim()).toBe('Body with an attachment')
      expect(email.attachments).toHaveLength(1)

      const stored = email.attachments[0]!
      expect(stored.filename).toBe('hello.txt')
      expect(stored.contentType).toBe('text/plain')
      expect(stored.contentDisposition).toBe('attachment')

      // The shared pipeline writes the part to disk; read it back the way the
      // API's attachment route does.
      const { stream } = await smtp.getEmailAttachment(email.id, stored.generatedFileName)
      const chunks: Buffer[] = []
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk as Buffer))
      }
      expect(Buffer.concat(chunks).toString()).toBe(attachment)
    })

    it('falls back to the message headers for sender and recipients', async () => {
      const response = await sendV1({
        Action: 'SendRawEmail',
        'RawMessage.Data': Buffer.from(rawMessage).toString('base64'),
      })

      expect(response.statusCode).toBe(200)

      const email = (await storedEmails())[0]!
      expect(email.envelope.from.address).toBe('raw@example.com')
      expect(email.envelope.to[0]?.address).toBe('to@example.com')
    })

    it('rejects a message with no recipients anywhere', async () => {
      const orphan = ['From: raw@example.com', 'Subject: No recipients', '', 'body', ''].join(
        '\r\n'
      )

      const response = await sendV1({
        Action: 'SendRawEmail',
        'RawMessage.Data': Buffer.from(orphan).toString('base64'),
      })

      expect(response.statusCode).toBe(400)
      expect(response.body).toContain('<Code>InvalidParameterValue</Code>')
    })

    it('rejects data that is not base64', async () => {
      const response = await sendV1({
        Action: 'SendRawEmail',
        'Destinations.member.1': 'to@example.com',
        'RawMessage.Data': 'not base64!!',
      })

      expect(response.statusCode).toBe(400)
      expect(response.body).toContain('<Code>InvalidParameterValue</Code>')
    })

    it('preserves the raw message byte for byte in the stored .eml', async () => {
      await sendV1({
        Action: 'SendRawEmail',
        'Destinations.member.1': 'to@example.com',
        'RawMessage.Data': Buffer.from(rawMessage).toString('base64'),
      })

      const email = (await storedEmails())[0]!

      // smtp.getRawEmail streams the .eml written by the shared pipeline
      const chunks: Buffer[] = []
      for await (const chunk of await smtp.getRawEmail(email.id)) {
        chunks.push(Buffer.from(chunk as Buffer))
      }

      expect(Buffer.concat(chunks).toString()).toBe(rawMessage)
    })
  })

  describe('SES v2 SendEmail', () => {
    function simple(overrides: Record<string, unknown> = {}) {
      return {
        FromEmailAddress: 'v2@example.com',
        Destination: { ToAddresses: ['to@example.com'] },
        Content: {
          Simple: {
            Subject: { Data: 'Hello from SES v2' },
            Body: { Text: { Data: 'v2 text body' } },
          },
        },
        ...overrides,
      }
    }

    it('stores a simple message and returns JSON', async () => {
      const response = await sendV2(simple())

      expect(response.statusCode).toBe(200)
      expect(response.headers['content-type']).toContain('application/json')
      expect(response.json()).toEqual({ MessageId: expect.any(String) })
      expect(response.headers['x-amzn-requestid']).toBeTruthy()

      const emails = await storedEmails()
      expect(emails).toHaveLength(1)
      expect(emails[0]!.subject).toBe('Hello from SES v2')
      expect(emails[0]!.from?.[0]?.address).toBe('v2@example.com')
      expect(emails[0]!.text?.trim()).toBe('v2 text body')
    })

    it('composes HTML, CC, BCC and extra headers', async () => {
      const response = await sendV2(
        simple({
          Destination: {
            ToAddresses: ['to@example.com'],
            CcAddresses: ['cc@example.com'],
            BccAddresses: ['bcc@example.com'],
          },
          ReplyToAddresses: ['reply@example.com'],
          Content: {
            Simple: {
              Subject: { Data: 'Full v2 message' },
              Body: {
                Text: { Data: 'plain' },
                Html: { Data: '<p>html</p>' },
              },
              Headers: [{ Name: 'List-Unsubscribe', Value: '<mailto:unsub@example.com>' }],
            },
          },
        })
      )

      expect(response.statusCode).toBe(200)

      const email = (await storedEmails())[0]!
      expect(email.text?.trim()).toBe('plain')
      expect(email.html).toContain('html')
      expect(email.cc?.[0]?.address).toBe('cc@example.com')
      expect(email.calculatedBcc?.map((address) => address.address)).toContain('bcc@example.com')

      // mailparser folds List-* headers into a structured `list` value, so
      // check the header on the stored source instead.
      const chunks: Buffer[] = []
      for await (const chunk of await smtp.getRawEmail(email.id)) {
        chunks.push(Buffer.from(chunk as Buffer))
      }
      expect(Buffer.concat(chunks).toString()).toContain(
        'List-Unsubscribe: <mailto:unsub@example.com>'
      )
    })

    it('stores a raw message', async () => {
      const raw = [
        'From: raw-v2@example.com',
        'To: to@example.com',
        'Subject: Raw v2',
        '',
        'raw v2 body',
        '',
      ].join('\r\n')

      const response = await sendV2({
        FromEmailAddress: 'raw-v2@example.com',
        Destination: { ToAddresses: ['to@example.com'] },
        Content: { Raw: { Data: Buffer.from(raw).toString('base64') } },
      })

      expect(response.statusCode).toBe(200)

      const email = (await storedEmails())[0]!
      expect(email.subject).toBe('Raw v2')
      expect(email.text?.trim()).toBe('raw v2 body')
      expect(email.from?.[0]?.address).toBe('raw-v2@example.com')
    })

    it('stores inline CID attachments from a multipart raw message', async () => {
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      )
      const raw = [
        'From: raw-v2@example.com',
        'To: to@example.com',
        'Subject: Raw v2 inline image',
        'MIME-Version: 1.0',
        'Content-Type: multipart/related; boundary="SES-BOUNDARY"',
        '',
        '--SES-BOUNDARY',
        'Content-Type: text/html; charset=UTF-8',
        '',
        '<p><img src="cid:pixel@maildev"></p>',
        '',
        '--SES-BOUNDARY',
        'Content-Type: image/png; name="pixel.png"',
        'Content-Disposition: inline; filename="pixel.png"',
        'Content-ID: <pixel@maildev>',
        'Content-Transfer-Encoding: base64',
        '',
        png.toString('base64'),
        '',
        '--SES-BOUNDARY--',
        '',
      ].join('\r\n')

      const response = await sendV2({
        FromEmailAddress: 'raw-v2@example.com',
        Destination: { ToAddresses: ['to@example.com'] },
        Content: { Raw: { Data: Buffer.from(raw).toString('base64') } },
      })

      expect(response.statusCode).toBe(200)

      const email = (await storedEmails())[0]!
      // MailDev inlines CID images as data URIs so the HTML renders without a
      // second request.
      expect(email.html).toContain('data:image/png;base64,')

      const stored = email.attachments[0]!
      expect(stored.filename).toBe('pixel.png')
      expect(stored.contentType).toBe('image/png')
      expect(stored.contentDisposition).toBe('inline')
      expect(stored.contentId).toBe('pixel@maildev')

      const { stream } = await smtp.getEmailAttachment(email.id, stored.generatedFileName)
      const chunks: Buffer[] = []
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk as Buffer))
      }
      expect(Buffer.concat(chunks).equals(png)).toBe(true)
    })

    it('derives the raw envelope from the headers when Destination is absent', async () => {
      const raw = [
        'From: raw-v2@example.com',
        'To: rawto@example.com',
        'Subject: Raw v2 no destination',
        '',
        'body',
        '',
      ].join('\r\n')

      const response = await sendV2({
        Content: { Raw: { Data: Buffer.from(raw).toString('base64') } },
      })

      expect(response.statusCode).toBe(200)

      const email = (await storedEmails())[0]!
      expect(email.envelope.from.address).toBe('raw-v2@example.com')
      expect(email.envelope.to[0]?.address).toBe('rawto@example.com')
    })

    it('rejects templates in the v2 error format', async () => {
      const response = await sendV2(simple({ Content: { Template: { TemplateName: 'welcome' } } }))

      expect(response.statusCode).toBe(400)
      expect(response.headers['x-amzn-errortype']).toBe('BadRequestException')
      expect(response.json().message).toContain('Template')
    })

    it('rejects a non-object body', async () => {
      const response = await api.server.inject({
        method: 'POST',
        url: '/ses/v2/email/outbound-emails',
        headers: { 'content-type': 'application/json' },
        payload: '"not an object"',
      })

      expect(response.statusCode).toBe(400)
      expect(response.json().message).toContain('JSON object')
    })

    it('rejects requests without a sender', async () => {
      const response = await sendV2(simple({ FromEmailAddress: undefined }))

      expect(response.statusCode).toBe(400)
      expect(response.headers['x-amzn-errortype']).toBe('BadRequestException')
      expect(response.json().message).toContain('FromEmailAddress')
    })

    it('rejects requests without recipients', async () => {
      const response = await sendV2(simple({ Destination: { ToAddresses: [] } }))

      expect(response.statusCode).toBe(400)
      expect(response.json().message).toContain('recipient')
    })
  })

  describe('protocol handling', () => {
    it('reports unsupported v1 actions as an SES XML error', async () => {
      const response = await sendV1({
        Action: 'CreateConfigurationSet',
        ConfigurationSetName: 'test',
      })

      expect(response.statusCode).toBe(400)
      expect(response.body).toContain('<Code>InvalidAction</Code>')
      expect(response.body).toContain('<ErrorResponse')
    })

    it('reports a missing v1 action as an SES error', async () => {
      const response = await sendV1({ Version: '2010-12-01' })

      expect(response.statusCode).toBe(400)
      expect(response.body).toContain('<Code>InvalidAction</Code>')
    })

    it('answers unsupported v2 operations in JSON', async () => {
      const response = await api.server.inject({
        method: 'POST',
        url: '/ses/v2/email/templates',
        headers: { 'content-type': 'application/json' },
        payload: '{}',
      })

      expect(response.statusCode).toBe(400)
      expect(response.headers['x-amzn-errortype']).toBe('BadRequestException')
      expect(response.json().message).toContain('not implemented')
    })

    it('answers unsupported paths under the SES mount point', async () => {
      const response = await api.server.inject({
        method: 'GET',
        url: '/ses/whatever',
      })

      expect(response.statusCode).toBe(400)
      expect(response.body).toContain('<Code>InvalidAction</Code>')
    })

    it('accepts both /ses and /ses/ for the v1 endpoint', async () => {
      for (const url of ['/ses', '/ses/']) {
        const response = await api.server.inject({
          method: 'POST',
          url,
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: new URLSearchParams({
            Action: 'SendEmail',
            Source: 'sender@example.com',
            'Destination.ToAddresses.member.1': 'to@example.com',
            'Message.Subject.Data': `Trailing slash ${url}`,
            'Message.Body.Text.Data': 'body',
          }).toString(),
        })

        expect(response.statusCode).toBe(200)
      }
    })

    it('answers with an SES error when the API runs without an SMTP server', async () => {
      const storageOnly = new MemoryStorage()
      await storageOnly.initialize()
      const noSMTP = createAPIServer({ storage: storageOnly, port: 0 })
      await noSMTP.start()

      try {
        const response = await noSMTP.server.inject({
          method: 'POST',
          url: '/ses/',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: new URLSearchParams({
            Action: 'SendEmail',
            Source: 'sender@example.com',
            'Destination.ToAddresses.member.1': 'to@example.com',
            'Message.Subject.Data': 'No SMTP',
            'Message.Body.Text.Data': 'body',
          }).toString(),
        })

        expect(response.statusCode).toBe(503)
        expect(response.body).toContain('<Code>ServiceUnavailable</Code>')
      } finally {
        await noSMTP.stop()
        await storageOnly.close()
      }
    })

    it('is served under the configured base path', async () => {
      const based = createAPIServer({ storage, smtp, port: 0, basePath: '/maildev' })
      await based.start()

      try {
        const response = await based.server.inject({
          method: 'POST',
          url: '/maildev/ses/v2/email/outbound-emails',
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify({
            FromEmailAddress: 'sender@example.com',
            Destination: { ToAddresses: ['to@example.com'] },
            Content: {
              Simple: {
                Subject: { Data: 'Base path' },
                Body: { Text: { Data: 'body' } },
              },
            },
          }),
        })

        expect(response.statusCode).toBe(200)
        expect(response.json()).toEqual({ MessageId: expect.any(String) })
      } finally {
        await based.stop()
      }
    })
    describe('SES credentials', () => {
      const credentials = {
        keyId: 'AKIAIOSFODNN7EXAMPLE',
        accessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      }

      /** A SigV4 Authorization header, as an AWS client would send it */
      const authorization = (keyId: string) =>
        `AWS4-HMAC-SHA256 Credential=${keyId}/20240101/us-east-1/ses/aws4_request, ` +
        'SignedHeaders=content-type;host;x-amz-date, Signature=deadbeef'

      const v1Payload = () =>
        new URLSearchParams({
          Action: 'SendEmail',
          Source: 'sender@example.com',
          'Destination.ToAddresses.member.1': 'to@example.com',
          'Message.Subject.Data': 'Signed message',
          'Message.Body.Text.Data': 'body',
        }).toString()

      const v2Payload = () =>
        JSON.stringify({
          FromEmailAddress: 'sender@example.com',
          Destination: { ToAddresses: ['to@example.com'] },
          Content: {
            Simple: {
              Subject: { Data: 'Signed message' },
              Body: { Text: { Data: 'body' } },
            },
          },
        })

      beforeEach(async () => {
        await restartAPI({ credentials })
      })

      it('rejects unsigned v1 requests', async () => {
        const response = await api.server.inject({
          method: 'POST',
          url: '/ses/',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: v1Payload(),
        })

        expect(response.statusCode).toBe(403)
        expect(response.body).toContain('MissingAuthenticationToken')
      })

      it('rejects v1 requests signed with another access key id', async () => {
        const response = await api.server.inject({
          method: 'POST',
          url: '/ses/',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            authorization: authorization('AKIAZZZZZZZZZZZZZZZZ'),
          },
          payload: v1Payload(),
        })

        expect(response.statusCode).toBe(403)
        expect(response.body).toContain('InvalidClientTokenId')
      })

      it('accepts v1 requests signed with the configured key id', async () => {
        const response = await api.server.inject({
          method: 'POST',
          url: '/ses/',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            authorization: authorization(credentials.keyId),
          },
          payload: v1Payload(),
        })

        expect(response.statusCode).toBe(200)
        expect((await storedEmails())[0]!.subject).toBe('Signed message')
      })

      it('rejects unsigned v2 requests in the v2 error format', async () => {
        const response = await api.server.inject({
          method: 'POST',
          url: '/ses/v2/email/outbound-emails',
          headers: { 'content-type': 'application/json' },
          payload: v2Payload(),
        })

        expect(response.statusCode).toBe(403)
        expect(response.headers['x-amzn-errortype']).toBe('UnrecognizedClientException')
      })

      it('accepts v2 requests signed with the configured key id', async () => {
        const response = await api.server.inject({
          method: 'POST',
          url: '/ses/v2/email/outbound-emails',
          headers: {
            'content-type': 'application/json',
            authorization: authorization(credentials.keyId),
          },
          payload: v2Payload(),
        })

        expect(response.statusCode).toBe(200)
        expect(response.json()).toEqual({ MessageId: expect.any(String) })
      })
    })
  })
})
