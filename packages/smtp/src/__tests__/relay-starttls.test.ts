import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import nodemailer from 'nodemailer'
import { SMTPServer as SMTPServerLib } from 'smtp-server'
import { MemoryStorage } from '@maildev/core'
import { SMTPServer } from '../server.js'

describe('relay STARTTLS', () => {
  let mailDir: string
  let storage: MemoryStorage
  let source: SMTPServer
  let upstream: SMTPServerLib
  let upstreamPort: number
  // `session.secure` of every message the upstream server received
  let deliveries: boolean[]
  let rejectDelivery: boolean

  beforeEach(async () => {
    mailDir = await mkdtemp(join(tmpdir(), 'maildev-relay-tls-'))
    storage = new MemoryStorage()
    await storage.initialize()
    deliveries = []
    rejectDelivery = false

    // A plain-port relay that advertises STARTTLS, like a submission server on 587.
    upstream = new SMTPServerLib({
      authOptional: true,
      logger: false,
      onData(stream, session, callback) {
        deliveries.push(session.secure)
        stream.on('end', () => callback(rejectDelivery ? new Error('Rejected by test server') : undefined))
        stream.resume()
      },
    })
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()))
    upstreamPort = (upstream.server.address() as AddressInfo).port

    source = new SMTPServer({ storage, mailDir, port: 0, host: '127.0.0.1' })
    await source.start()
  })

  afterEach(async () => {
    await source.stop()
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
    await rm(mailDir, { recursive: true, force: true })
  })

  const send = () => {
    const transport = nodemailer.createTransport({
      host: '127.0.0.1',
      port: source.getPort(),
      secure: false,
    })
    return transport.sendMail({
      from: 'a@example.com',
      to: 'b@example.com',
      subject: 'relay me',
      text: 'hello',
    })
  }

  it('upgrades the relay connection with STARTTLS when the server offers it', async () => {
    source.setupRelay({ host: '127.0.0.1', port: upstreamPort, secure: false })
    source.setAutoRelay({ enabled: true })

    await send()

    expect(deliveries).toEqual([true])
    expect(source.getCounters()).toEqual({ received: 1, relayed: 1, relayFailures: 0 })
  })

  it('counts failed auto-relay and successful manual retry separately', async () => {
    source.setupRelay({ host: '127.0.0.1', port: upstreamPort, secure: false })
    source.setAutoRelay({ enabled: true })
    rejectDelivery = true
    await send()
    expect(source.getCounters()).toEqual({ received: 1, relayed: 0, relayFailures: 1 })

    rejectDelivery = false
    const [email] = await storage.getAll()
    await source.relayEmail(email!)
    expect(source.getCounters()).toEqual({ received: 1, relayed: 1, relayFailures: 1 })
  })

  it('does not count a filtered message as a failed delivery', async () => {
    source.setupRelay({ host: '127.0.0.1', port: upstreamPort, secure: false })
    source.setAutoRelay({ enabled: true, rules: [{ deny: '*' }] })

    await send()

    expect(deliveries).toEqual([])
    expect(source.getCounters()).toEqual({ received: 1, relayed: 0, relayFailures: 0 })
  })

  it('stays on cleartext with ignoreTLS even when the server offers STARTTLS', async () => {
    source.setupRelay({ host: '127.0.0.1', port: upstreamPort, secure: false, ignoreTLS: true })
    source.setAutoRelay({ enabled: true })

    await send()

    expect(deliveries).toEqual([false])
  })
})
