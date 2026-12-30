import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import net, { type AddressInfo } from 'node:net'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { MemoryStorage } from '@maildev/core'
import { SMTPServer } from '../server.js'

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as AddressInfo).port
      srv.close(() => resolve(port))
    })
  })
}

function ehlo(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(port, '127.0.0.1')
    sock.setEncoding('utf8')
    sock.setTimeout(5000, () => {
      sock.destroy()
      reject(new Error('SMTP timeout'))
    })
    let buf = ''
    let greeted = false
    sock.on('data', (chunk) => {
      buf += chunk
      if (!greeted && buf.includes('\n')) {
        greeted = true
        buf = ''
        sock.write('EHLO test.example\r\n')
        return
      }
      if (buf.split(/\r?\n/).some((line) => line.startsWith('250 '))) {
        sock.end()
        resolve(buf)
      }
    })
    sock.on('error', reject)
  })
}

const execFileAsync = promisify(execFile)

async function selfSignedPair(dir: string): Promise<{ certPath: string; keyPath: string }> {
  const certPath = join(dir, 'cert.pem')
  const keyPath = join(dir, 'key.pem')
  await execFileAsync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', keyPath, '-out', certPath, '-days', '1',
    '-subj', '/CN=maildev-test',
  ])
  return { certPath, keyPath }
}

describe('STARTTLS advertising', () => {
  const servers: SMTPServer[] = []
  const dirs: string[] = []

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.stop()))
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  async function start(options: ConstructorParameters<typeof SMTPServer>[0] = {}) {
    const mailDir = await mkdtemp(join(tmpdir(), 'maildev-starttls-'))
    dirs.push(mailDir)
    const storage = new MemoryStorage()
    await storage.initialize()
    const port = await freePort()
    const server = new SMTPServer({ storage, mailDir, port, host: '127.0.0.1', ...options })
    servers.push(server)
    await server.start()
    return port
  }

  it('hides STARTTLS by default', async () => {
    const port = await start()
    const reply = await ehlo(port)
    expect(reply).not.toMatch(/STARTTLS/i)
  })

  it('advertises STARTTLS when incomingStarttls is enabled with a certificate', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maildev-starttls-certs-'))
    dirs.push(dir)
    const { certPath, keyPath } = await selfSignedPair(dir)
    const port = await start({ incomingStarttls: true, certPath, keyPath })
    const reply = await ehlo(port)
    expect(reply).toMatch(/250[- ]STARTTLS/)
  })

  it('keeps STARTTLS hidden when the flag is set without a certificate', async () => {
    const port = await start({ incomingStarttls: true })
    const reply = await ehlo(port)
    expect(reply).not.toMatch(/STARTTLS/i)
  })
})
