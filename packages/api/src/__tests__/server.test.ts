import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { APIServer, createAPIServer } from '../server.js'
import { MemoryStorage, type Email } from '@maildev/core'
import { SMTPServer } from '@maildev/smtp'

describe('APIServer', () => {
  let server: APIServer
  let storage: MemoryStorage

  beforeEach(async () => {
    storage = new MemoryStorage()
    await storage.initialize()
  })

  afterEach(async () => {
    if (server) {
      await server.stop()
    }
    await storage.close()
  })

  describe('createAPIServer', () => {
    it('should create an API server instance', () => {
      server = createAPIServer({ storage })
      expect(server).toBeInstanceOf(APIServer)
    })
  })

  describe('getAddress', () => {
    it('returns null before the server is listening', () => {
      server = createAPIServer({ storage, port: 0 })
      expect(server.getAddress()).toBeNull()
      expect(server.getPort()).toBeNull()
    })

    it('exposes the OS-assigned ephemeral port after listening with port 0', async () => {
      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const address = server.getAddress()
      expect(address).not.toBeNull()
      expect(address!.port).toBeGreaterThan(0)
      expect(server.getPort()).toBe(address!.port)
    })
  })

  describe('health check', () => {
    it('should return true on GET /api/healthz', async () => {
      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/healthz',
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toBe(true)
    })
  })

  describe('Prometheus metrics', () => {
    it('does not register /metrics by default', async () => {
      server = createAPIServer({ storage })
      await server.registerPlugins()
      expect((await server.server.inject('/metrics')).statusCode).toBe(404)
    })

    it('uses the base path and web auth, and reads the current count without loading messages', async () => {
      server = createAPIServer({
        storage,
        metrics: true,
        basePath: '/mail',
        auth: { type: 'basic', user: 'admin', pass: 'secret' },
      })
      await server.registerPlugins()
      const count = vi.spyOn(storage, 'count').mockResolvedValueOnce(3).mockResolvedValueOnce(0)
      const list = vi.spyOn(storage, 'getAll')
      const headers = { authorization: 'Basic ' + Buffer.from('admin:secret').toString('base64') }
      const scrape = () => server.server.inject({ method: 'GET', url: '/mail/metrics', headers })

      expect((await server.server.inject('/mail/api/healthz')).statusCode).toBe(200)
      expect((await server.server.inject('/mail/metrics')).statusCode).toBe(401)
      expect((await server.server.inject({ method: 'GET', url: '/metrics', headers })).statusCode).toBe(404)
      expect(count).not.toHaveBeenCalled()

      const response = await scrape()
      expect(response.statusCode).toBe(200)
      expect(response.headers['content-type']).toContain('text/plain; version=0.0.4')
      expect(response.body).toContain('# TYPE maildev_emails_stored gauge\nmaildev_emails_stored 3\n')
      expect(response.body).toMatch(/^maildev_uptime_seconds \d+(\.\d+)?$/m)
      expect(response.body).not.toContain('maildev_emails_received_total')
      expect((await scrape()).body).toContain('maildev_emails_stored 0\n')
      expect(list).not.toHaveBeenCalled()
    })

    it('fails the scrape without returning private storage errors or a false zero', async () => {
      server = createAPIServer({ storage, metrics: true, basePath: '/mail/' })
      await server.registerPlugins()
      vi.spyOn(storage, 'count').mockRejectedValueOnce(new Error('private mailbox path'))

      const response = await server.server.inject('/mail/metrics')
      expect(response.statusCode).toBe(503)
      expect(response.body).not.toContain('private mailbox path')
      expect(response.body).not.toContain('maildev_emails_stored')
      expect((await server.server.inject('/mail/metrics')).statusCode).toBe(200)
    })

    it('exposes only aggregate SMTP counters and leaves scrapes idempotent', async () => {
      const mailDir = await mkdtemp(join(tmpdir(), 'maildev-metrics-'))
      try {
        const smtp = new SMTPServer({ storage, mailDir })
        vi.spyOn(smtp, 'getCounters').mockReturnValue({ received: 7, relayed: 3, relayFailures: 2 })
        server = createAPIServer({ storage, smtp, metrics: true })
        await server.registerPlugins()

        for (let i = 0; i < 2; i++) {
          const { body } = await server.server.inject('/metrics')
          expect(body).toContain('# TYPE maildev_emails_received_total counter\nmaildev_emails_received_total 7\n')
          expect(body).toContain('maildev_emails_relayed_total 3\n')
          expect(body).toContain('maildev_relay_failures_total 2\n')
          expect(body.trim().split('\n').filter((line) => !line.startsWith('#'))).toHaveLength(5)
          expect(body.endsWith('\n')).toBe(true)
        }
      } finally {
        await rm(mailDir, { recursive: true, force: true })
      }
    })
  })

  describe('config endpoint', () => {
    it('should return config on GET /api/config', async () => {
      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/config',
      })

      expect(response.statusCode).toBe(200)
      const config = response.json()
      expect(config.version).toBeDefined()
      expect(config.isOutgoingEnabled).toBe(false)
    })
  })

  describe('email routes', () => {
    it('should return empty array on GET /email when no emails', async () => {
      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/email',
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual([])
    })

    it('should return emails on GET /email', async () => {
      const testEmail: Email = {
        id: 'test-123',
        time: new Date(),
        read: false,
        subject: 'Test Subject',
        source: '/path/to/email.eml',
        size: 1024,
        sizeHuman: '1.0 KB',
        from: [{ address: 'sender@example.com' }],
        to: [{ address: 'recipient@example.com' }],
        headers: {},
        attachments: [],
        envelope: {
          from: { address: 'sender@example.com' },
          to: [{ address: 'recipient@example.com' }],
        },
        calculatedBcc: [],
      }
      await storage.save(testEmail)

      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/email',
      })

      expect(response.statusCode).toBe(200)
      const emails = response.json()
      expect(emails).toHaveLength(1)
      expect(emails[0].id).toBe('test-123')
    })

    it('should return single email on GET /email/:id', async () => {
      const testEmail: Email = {
        id: 'test-456',
        time: new Date(),
        read: false,
        subject: 'Another Test',
        source: '/path/to/email.eml',
        size: 2048,
        sizeHuman: '2.0 KB',
        from: [{ address: 'from@example.com' }],
        to: [{ address: 'to@example.com' }],
        headers: {},
        attachments: [],
        envelope: {
          from: { address: 'from@example.com' },
          to: [{ address: 'to@example.com' }],
        },
        calculatedBcc: [],
      }
      await storage.save(testEmail)

      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/email/test-456',
      })

      expect(response.statusCode).toBe(200)
      const email = response.json()
      expect(email.id).toBe('test-456')
      expect(email.subject).toBe('Another Test')
    })

    it('should mark email as read when fetched', async () => {
      const testEmail: Email = {
        id: 'test-789',
        time: new Date(),
        read: false,
        subject: 'Unread Email',
        source: '/path/to/email.eml',
        size: 512,
        sizeHuman: '512 B',
        from: [{ address: 'sender@test.com' }],
        to: [{ address: 'recipient@test.com' }],
        headers: {},
        attachments: [],
        envelope: {
          from: { address: 'sender@test.com' },
          to: [{ address: 'recipient@test.com' }],
        },
        calculatedBcc: [],
      }
      await storage.save(testEmail)

      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/email/test-789',
      })

      expect(response.statusCode).toBe(200)
      expect(response.json().read).toBe(true)

      // Verify it was saved
      const saved = await storage.getById('test-789')
      expect(saved?.read).toBe(true)

      // The inbox badge uses the server-wide count on the next refresh.
      const summary = await server.server.inject({
        method: 'GET',
        url: '/api/email/summary',
      })
      expect(summary.json().unread).toBe(0)
    })

    it('should emit readMail over the socket only on the first open', async () => {
      const testEmail: Email = {
        id: 'socket-read',
        time: new Date(),
        read: false,
        subject: 'Unread Email',
        source: '/path/to/email.eml',
        size: 512,
        sizeHuman: '512 B',
        from: [{ address: 'sender@test.com' }],
        to: [{ address: 'recipient@test.com' }],
        headers: {},
        attachments: [],
        envelope: {
          from: { address: 'sender@test.com' },
          to: [{ address: 'recipient@test.com' }],
        },
        calculatedBcc: [],
      }
      await storage.save(testEmail)

      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const emit = vi.fn()
      // The socket only exists in SMTP mode; stand in a spy so the route's
      // `this.io?.emit` is observable. `close` lets server.stop() tear it down.
      ;(server as unknown as { io?: { emit: typeof emit; close: (cb: () => void) => void } }).io =
        { emit, close: (cb) => cb() }

      await server.server.inject({ method: 'GET', url: '/api/email/socket-read' })
      expect(emit).toHaveBeenCalledWith('readMail', { id: 'socket-read' })

      // Already read on the second open, so nothing is broadcast
      emit.mockClear()
      await server.server.inject({ method: 'GET', url: '/api/email/socket-read' })
      expect(emit).not.toHaveBeenCalled()
    })

    it('should emit readAllMail only when read-all changed something', async () => {
      const unread: Email = {
        id: 'bulk-unread',
        time: new Date(),
        read: false,
        subject: 'Unread',
        source: '/path/to/email.eml',
        size: 512,
        sizeHuman: '512 B',
        from: [{ address: 'sender@test.com' }],
        to: [{ address: 'recipient@test.com' }],
        headers: {},
        attachments: [],
        envelope: {
          from: { address: 'sender@test.com' },
          to: [{ address: 'recipient@test.com' }],
        },
        calculatedBcc: [],
      }
      await storage.save(unread)

      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const emit = vi.fn()
      // The socket only exists in SMTP mode; stand in a spy so the route's
      // `this.io?.emit` is observable. `close` lets server.stop() tear it down.
      ;(server as unknown as { io?: { emit: typeof emit; close: (cb: () => void) => void } }).io =
        { emit, close: (cb) => cb() }

      await server.server.inject({ method: 'PATCH', url: '/api/email/read-all' })
      expect(emit).toHaveBeenCalledWith('readAllMail')

      // Everything is already read, so a second call changes nothing
      emit.mockClear()
      await server.server.inject({ method: 'PATCH', url: '/api/email/read-all' })
      expect(emit).not.toHaveBeenCalled()
    })

    it('should return 404 for non-existent email', async () => {
      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/email/non-existent',
      })

      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ error: 'Email was not found' })
    })

    it('should delete email on DELETE /email/:id', async () => {
      const testEmail: Email = {
        id: 'delete-me',
        time: new Date(),
        read: false,
        subject: 'To Delete',
        source: '/path/to/email.eml',
        size: 256,
        sizeHuman: '256 B',
        from: [{ address: 'from@test.com' }],
        to: [{ address: 'to@test.com' }],
        headers: {},
        attachments: [],
        envelope: {
          from: { address: 'from@test.com' },
          to: [{ address: 'to@test.com' }],
        },
        calculatedBcc: [],
      }
      await storage.save(testEmail)

      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'DELETE',
        url: '/api/email/delete-me',
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toBe(true)

      // Verify deletion
      const deleted = await storage.getById('delete-me')
      expect(deleted).toBeUndefined()
    })

    it('should delete multiple emails on POST /email/delete', async () => {
      const emails: Email[] = [
        {
          id: 'bulk-1',
          time: new Date(),
          read: false,
          subject: 'Bulk Email 1',
          source: '/path/1.eml',
          size: 100,
          sizeHuman: '100 B',
          from: [{ address: 'a@test.com' }],
          to: [{ address: 'b@test.com' }],
          headers: {},
          attachments: [],
          envelope: { from: { address: 'a@test.com' }, to: [{ address: 'b@test.com' }] },
          calculatedBcc: [],
        },
        {
          id: 'bulk-2',
          time: new Date(),
          read: false,
          subject: 'Bulk Email 2',
          source: '/path/2.eml',
          size: 200,
          sizeHuman: '200 B',
          from: [{ address: 'c@test.com' }],
          to: [{ address: 'd@test.com' }],
          headers: {},
          attachments: [],
          envelope: { from: { address: 'c@test.com' }, to: [{ address: 'd@test.com' }] },
          calculatedBcc: [],
        },
        {
          id: 'keep-me',
          time: new Date(),
          read: false,
          subject: 'Keep Email',
          source: '/path/3.eml',
          size: 300,
          sizeHuman: '300 B',
          from: [{ address: 'e@test.com' }],
          to: [{ address: 'f@test.com' }],
          headers: {},
          attachments: [],
          envelope: { from: { address: 'e@test.com' }, to: [{ address: 'f@test.com' }] },
          calculatedBcc: [],
        },
      ]

      for (const email of emails) {
        await storage.save(email)
      }

      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'POST',
        url: '/api/email/delete',
        payload: {
          ids: ['bulk-1', 'bulk-2', 'bulk-1', 'missing'],
        },
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        deleted: ['bulk-1', 'bulk-2'],
        notFound: ['missing'],
      })

      expect(await storage.getById('bulk-1')).toBeUndefined()
      expect(await storage.getById('bulk-2')).toBeUndefined()
      expect(await storage.getById('keep-me')).toBeDefined()
    })

    it('should reject invalid bulk delete payloads', async () => {
      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const missingBodyResponse = await server.server.inject({
        method: 'POST',
        url: '/api/email/delete',
      })

      expect(missingBodyResponse.statusCode).toBe(400)
      expect(missingBodyResponse.json()).toEqual({
        error: 'Request body must include an ids array of email IDs',
      })

      const invalidPayloads: Array<Record<string, unknown>> = [
        {},
        { ids: 'not-an-array' },
        { ids: ['valid-id', ''] },
        { ids: ['valid-id', 123] },
      ]

      for (const payload of invalidPayloads) {
        const response = await server.server.inject({
          method: 'POST',
          url: '/api/email/delete',
          payload,
        })

        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({
          error: 'Request body must include an ids array of email IDs',
        })
      }
    })

    it('should delete all emails on DELETE /email/all', async () => {
      const emails: Email[] = [
        {
          id: 'email-1',
          time: new Date(),
          read: false,
          subject: 'Email 1',
          source: '/path/1.eml',
          size: 100,
          sizeHuman: '100 B',
          from: [{ address: 'a@test.com' }],
          to: [{ address: 'b@test.com' }],
          headers: {},
          attachments: [],
          envelope: { from: { address: 'a@test.com' }, to: [{ address: 'b@test.com' }] },
          calculatedBcc: [],
        },
        {
          id: 'email-2',
          time: new Date(),
          read: false,
          subject: 'Email 2',
          source: '/path/2.eml',
          size: 200,
          sizeHuman: '200 B',
          from: [{ address: 'c@test.com' }],
          to: [{ address: 'd@test.com' }],
          headers: {},
          attachments: [],
          envelope: { from: { address: 'c@test.com' }, to: [{ address: 'd@test.com' }] },
          calculatedBcc: [],
        },
      ]

      for (const email of emails) {
        await storage.save(email)
      }

      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'DELETE',
        url: '/api/email/all',
      })

      expect(response.statusCode).toBe(200)

      // Verify all deleted
      const remaining = await storage.getAll()
      expect(remaining).toHaveLength(0)
    })

    it('should filter emails by query parameters', async () => {
      const emails: Email[] = [
        {
          id: 'filter-1',
          time: new Date(),
          read: false,
          subject: 'From Alice',
          source: '/path/1.eml',
          size: 100,
          sizeHuman: '100 B',
          from: [{ address: 'alice@test.com' }],
          to: [{ address: 'bob@test.com' }],
          headers: {},
          attachments: [],
          envelope: { from: { address: 'alice@test.com' }, to: [{ address: 'bob@test.com' }] },
          calculatedBcc: [],
        },
        {
          id: 'filter-2',
          time: new Date(),
          read: false,
          subject: 'From Charlie',
          source: '/path/2.eml',
          size: 200,
          sizeHuman: '200 B',
          from: [{ address: 'charlie@test.com' }],
          to: [{ address: 'bob@test.com' }],
          headers: {},
          attachments: [],
          envelope: { from: { address: 'charlie@test.com' }, to: [{ address: 'bob@test.com' }] },
          calculatedBcc: [],
        },
      ]

      for (const email of emails) {
        await storage.save(email)
      }

      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/email?from.address=alice@test.com',
      })

      expect(response.statusCode).toBe(200)
      const filtered = response.json()
      expect(filtered).toHaveLength(1)
      expect(filtered[0].id).toBe('filter-1')
    })
  })

  describe('authentication', () => {
    it('should allow requests when auth is not configured', async () => {
      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/email',
      })

      expect(response.statusCode).toBe(200)
    })

    it('should require auth when configured', async () => {
      server = createAPIServer({
        storage,
        port: 0,
        auth: { type: 'basic', user: 'admin', pass: 'secret' },
      })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/email',
      })

      expect(response.statusCode).toBe(401)
    })

    it('should accept valid basic auth credentials', async () => {
      server = createAPIServer({
        storage,
        port: 0,
        auth: { type: 'basic', user: 'admin', pass: 'secret' },
      })
      await server.start()

      const credentials = Buffer.from('admin:secret').toString('base64')
      const response = await server.server.inject({
        method: 'GET',
        url: '/api/email',
        headers: {
          authorization: `Basic ${credentials}`,
        },
      })

      expect(response.statusCode).toBe(200)
    })

    it('should reject invalid credentials', async () => {
      server = createAPIServer({
        storage,
        port: 0,
        auth: { type: 'basic', user: 'admin', pass: 'secret' },
      })
      await server.start()

      const credentials = Buffer.from('admin:wrong').toString('base64')
      const response = await server.server.inject({
        method: 'GET',
        url: '/api/email',
        headers: {
          authorization: `Basic ${credentials}`,
        },
      })

      expect(response.statusCode).toBe(401)
    })

    it('should skip auth for health check', async () => {
      server = createAPIServer({
        storage,
        port: 0,
        auth: { type: 'basic', user: 'admin', pass: 'secret' },
      })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/healthz',
      })

      expect(response.statusCode).toBe(200)
    })
  })

  describe('base path', () => {
    it('should support custom base path', async () => {
      server = createAPIServer({ storage, port: 0, basePath: '/base' })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/base/api/healthz',
      })

      expect(response.statusCode).toBe(200)
    })

    it('should 404 on unprefixed route when base path is set', async () => {
      server = createAPIServer({ storage, port: 0, basePath: '/base' })
      await server.start()

      const response = await server.server.inject({
        method: 'GET',
        url: '/api/healthz',
      })

      expect(response.statusCode).toBe(404)
    })
  })

  describe('email html route cid rewrite', () => {
    let mailDir: string

    afterEach(async () => {
      if (mailDir) {
        await rm(mailDir, { recursive: true, force: true })
      }
    })

    it('rewrites inline cid attachments to URLs that resolve under the base path', async () => {
      mailDir = await mkdtemp(join(tmpdir(), 'maildev-html-cid-'))
      const smtp = new SMTPServer({ storage, mailDir })
      server = createAPIServer({ storage, port: 0, basePath: '/base', smtp })
      await server.start()

      const testEmail: Email = {
        id: 'test-123',
        time: new Date(),
        read: false,
        subject: 'Inline CID Email',
        source: '/path/to/email.eml',
        size: 1024,
        sizeHuman: '1.0 KB',
        from: [{ address: 'sender@example.com' }],
        to: [{ address: 'recipient@example.com' }],
        headers: {},
        html: '<img src="cid:logo">',
        attachments: [
          {
            filename: 'logo.png',
            generatedFileName: 'logo.png',
            contentType: 'image/png',
            contentDisposition: 'inline',
            contentId: 'logo',
            size: 4,
          },
        ],
        envelope: {
          from: { address: 'sender@example.com' },
          to: [{ address: 'recipient@example.com' }],
        },
        calculatedBcc: [],
      }
      await storage.save(testEmail)

      // The attachment route streams the file from mailDir/:id/:generatedFileName
      await mkdir(join(mailDir, 'test-123'))
      await writeFile(join(mailDir, 'test-123', 'logo.png'), Buffer.from('logo'))

      const html = await server.server.inject({
        method: 'GET',
        url: '/base/api/email/test-123/html',
      })

      expect(html.statusCode).toBe(200)
      expect(html.body).not.toContain('cid:')

      // The rewrite and the attachment route must agree on the URL shape —
      // this is the pairing #582 fixed.
      const src = html.body.match(/src="([^"]+)"/)?.[1]
      expect(src).toBe('/base/api/email/test-123/attachment/logo.png')

      const attachment = await server.server.inject({
        method: 'GET',
        url: src!,
      })
      expect(attachment.statusCode).toBe(200)
      expect(attachment.headers['content-type']).toBe('image/png')
    })

    it('rewrites cid attachments whose stored contentId keeps the Content-ID angle brackets', async () => {
      mailDir = await mkdtemp(join(tmpdir(), 'maildev-html-cid-'))
      const smtp = new SMTPServer({ storage, mailDir })
      server = createAPIServer({ storage, port: 0, basePath: '/base', smtp })
      await server.start()

      const testEmail: Email = {
        id: 'test-bracket-123',
        time: new Date(),
        read: false,
        subject: 'Inline CID Email',
        source: '/path/to/email.eml',
        size: 1024,
        sizeHuman: '1.0 KB',
        from: [{ address: 'sender@example.com' }],
        to: [{ address: 'recipient@example.com' }],
        headers: {},
        html: '<img src="cid:logo@example.com">',
        attachments: [
          {
            filename: 'logo.png',
            generatedFileName: 'logo.png',
            contentType: 'image/png',
            contentDisposition: 'inline',
            contentId: '<logo@example.com>',
            size: 4,
          },
        ],
        envelope: {
          from: { address: 'sender@example.com' },
          to: [{ address: 'recipient@example.com' }],
        },
        calculatedBcc: [],
      }
      await storage.save(testEmail)

      await mkdir(join(mailDir, 'test-bracket-123'))
      await writeFile(join(mailDir, 'test-bracket-123', 'logo.png'), Buffer.from('logo'))

      const html = await server.server.inject({
        method: 'GET',
        url: '/base/api/email/test-bracket-123/html',
      })

      expect(html.statusCode).toBe(200)
      expect(html.body).not.toContain('cid:')

      const src = html.body.match(/src="([^"]+)"/)?.[1]
      expect(src).toBe('/base/api/email/test-bracket-123/attachment/logo.png')

      const attachment = await server.server.inject({
        method: 'GET',
        url: src!,
      })
      expect(attachment.statusCode).toBe(200)
      expect(attachment.headers['content-type']).toBe('image/png')
    })
  })

  describe('MCP server', () => {
    it('should not have MCP routes when disabled', async () => {
      server = createAPIServer({ storage, port: 0 })
      await server.start()

      const response = await server.server.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'test', version: '1.0' },
          },
        },
      })

      expect(response.statusCode).toBe(404)
    })

    it('should initialize MCP session when enabled', async () => {
      server = createAPIServer({ storage, port: 0, mcp: { enabled: true } })
      await server.start()

      const response = await server.server.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'test', version: '1.0' },
          },
        },
      })

      expect(response.statusCode).toBe(200)
      expect(response.headers['mcp-session-id']).toBeDefined()

      // Parse SSE response
      const body = response.body
      expect(body).toContain('event: message')
      expect(body).toContain('"result"')
      expect(body).toContain('"serverInfo"')
      expect(body).toContain('"name":"maildev"')
    })

    it('should initialize multiple independent MCP sessions', async () => {
      server = createAPIServer({ storage, port: 0, mcp: { enabled: true } })
      await server.start()

      const initPayload = {
        method: 'POST' as const,
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'test', version: '1.0' },
          },
        },
      }

      // Each initialize spins up a fresh session bound to its own MCP server.
      // Sharing a single server across sessions previously made the second
      // connect() throw "Already connected to a transport".
      const first = await server.server.inject(initPayload)
      const second = await server.server.inject(initPayload)

      expect(first.statusCode).toBe(200)
      expect(second.statusCode).toBe(200)

      const firstSession = first.headers['mcp-session-id']
      const secondSession = second.headers['mcp-session-id']
      expect(firstSession).toBeDefined()
      expect(secondSession).toBeDefined()
      expect(firstSession).not.toBe(secondSession)
    })

    it('should reject a request with an unknown session ID', async () => {
      server = createAPIServer({ storage, port: 0, mcp: { enabled: true } })
      await server.start()

      const response = await server.server.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'mcp-session-id': 'does-not-exist',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        },
      })

      expect(response.statusCode).toBe(400)
      const body = JSON.parse(response.body)
      expect(body.error.message).toContain('No valid session ID')
    })

    it('should list MCP tools', async () => {
      server = createAPIServer({ storage, port: 0, mcp: { enabled: true } })
      await server.start()

      // First, initialize to get session ID
      const initResponse = await server.server.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'test', version: '1.0' },
          },
        },
      })

      const sessionId = initResponse.headers['mcp-session-id'] as string
      expect(sessionId).toBeDefined()

      // Now list tools
      const toolsResponse = await server.server.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'mcp-session-id': sessionId,
        },
        payload: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: {},
        },
      })

      expect(toolsResponse.statusCode).toBe(200)
      const body = toolsResponse.body

      // Should contain all 5 tools
      expect(body).toContain('maildev_search_emails')
      expect(body).toContain('maildev_get_email')
      expect(body).toContain('maildev_get_latest_email')
      expect(body).toContain('maildev_delete_email')
      expect(body).toContain('maildev_get_attachment')
    })

    it('should execute maildev_get_latest_email tool', async () => {
      // Add a test email
      const testEmail: Email = {
        id: 'mcp-test-email',
        time: new Date(),
        read: false,
        subject: 'MCP Test Email',
        text: 'This is a test email for MCP',
        source: '/path/to/email.eml',
        size: 512,
        sizeHuman: '512 B',
        from: [{ address: 'sender@mcp.test' }],
        to: [{ address: 'recipient@mcp.test' }],
        headers: {},
        attachments: [],
        envelope: {
          from: { address: 'sender@mcp.test' },
          to: [{ address: 'recipient@mcp.test' }],
        },
        calculatedBcc: [],
      }
      await storage.save(testEmail)

      server = createAPIServer({ storage, port: 0, mcp: { enabled: true } })
      await server.start()

      // Initialize session
      const initResponse = await server.server.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'test', version: '1.0' },
          },
        },
      })

      const sessionId = initResponse.headers['mcp-session-id'] as string

      // Call the tool
      const toolResponse = await server.server.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'mcp-session-id': sessionId,
        },
        payload: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'maildev_get_latest_email',
            arguments: {},
          },
        },
      })

      expect(toolResponse.statusCode).toBe(200)
      const body = toolResponse.body

      // Should contain the email data
      expect(body).toContain('MCP Test Email')
      expect(body).toContain('sender@mcp.test')
      expect(body).toContain('recipient@mcp.test')
      expect(body).toContain('This is a test email for MCP')
    })

    it('should execute maildev_search_emails tool with filters', async () => {
      // Add test emails
      const emails: Email[] = [
        {
          id: 'search-1',
          time: new Date(),
          read: false,
          subject: 'Welcome Email',
          text: 'Welcome to our service',
          source: '/path/1.eml',
          size: 100,
          sizeHuman: '100 B',
          from: [{ address: 'noreply@service.com' }],
          to: [{ address: 'user@example.com' }],
          headers: {},
          attachments: [],
          envelope: { from: { address: 'noreply@service.com' }, to: [{ address: 'user@example.com' }] },
          calculatedBcc: [],
        },
        {
          id: 'search-2',
          time: new Date(),
          read: false,
          subject: 'Password Reset',
          text: 'Click here to reset your password',
          source: '/path/2.eml',
          size: 200,
          sizeHuman: '200 B',
          from: [{ address: 'security@service.com' }],
          to: [{ address: 'user@example.com' }],
          headers: {},
          attachments: [],
          envelope: { from: { address: 'security@service.com' }, to: [{ address: 'user@example.com' }] },
          calculatedBcc: [],
        },
      ]

      for (const email of emails) {
        await storage.save(email)
      }

      server = createAPIServer({ storage, port: 0, mcp: { enabled: true } })
      await server.start()

      // Initialize session
      const initResponse = await server.server.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'test', version: '1.0' },
          },
        },
      })

      const sessionId = initResponse.headers['mcp-session-id'] as string

      // Search for password reset email
      const searchResponse = await server.server.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'mcp-session-id': sessionId,
        },
        payload: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'maildev_search_emails',
            arguments: {
              subject: 'Password',
            },
          },
        },
      })

      expect(searchResponse.statusCode).toBe(200)
      const body = searchResponse.body

      // Should find only the password reset email
      expect(body).toContain('Password Reset')
      expect(body).toContain('security@service.com')
      expect(body).not.toContain('Welcome Email')
    })

    it('should reject requests without Accept header', async () => {
      server = createAPIServer({ storage, port: 0, mcp: { enabled: true } })
      await server.start()

      const response = await server.server.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'Content-Type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'test', version: '1.0' },
          },
        },
      })

      // MCP transport returns 406 Not Acceptable when Accept header is missing
      expect(response.statusCode).toBe(406)
    })

    it('should support MCP with custom base path', async () => {
      server = createAPIServer({ storage, port: 0, basePath: '/api', mcp: { enabled: true } })
      await server.start()

      const response = await server.server.inject({
        method: 'POST',
        url: '/api/mcp',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'test', version: '1.0' },
          },
        },
      })

      expect(response.statusCode).toBe(200)
      expect(response.headers['mcp-session-id']).toBeDefined()
    })
  })
})
