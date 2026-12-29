import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MailDevClient } from './client.js'

describe('MailDevClient', () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('[]'))

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    fetchMock.mockClear()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  const requestedUrls = () => fetchMock.mock.calls.map(([url]) => url)

  it.each([
    ['http://localhost:1080', 'http://localhost:1080/api'],
    ['http://localhost:1080/', 'http://localhost:1080/api'],
    ['http://localhost:1080/api', 'http://localhost:1080/api'],
    ['http://localhost:1080/api/', 'http://localhost:1080/api'],
    ['http://localhost:1080/maildev', 'http://localhost:1080/maildev/api'],
  ])('sends every request for %s below %s', async (baseUrl, apiUrl) => {
    const client = new MailDevClient({ baseUrl })

    await client.getEmail('abc')
    await client.getEmailHtml('abc')
    await client.getEmailSource('abc')
    await client.getAttachment('abc', 'a b.txt')

    expect(requestedUrls()).toEqual([
      `${apiUrl}/email/abc`,
      `${apiUrl}/email/abc/html`,
      `${apiUrl}/email/abc/source`,
      `${apiUrl}/email/abc/attachment/a%20b.txt`,
    ])
  })

  it('adds the API path to MAILDEV_API_URL', async () => {
    vi.stubEnv('MAILDEV_API_URL', 'http://mail.test:8080')

    await new MailDevClient().getEmail('abc')

    expect(requestedUrls()).toEqual(['http://mail.test:8080/api/email/abc'])
  })

  it('declares a JSON body only when it sends one', async () => {
    const client = new MailDevClient({ baseUrl: 'http://localhost:1080' })

    await client.deleteEmail('abc')
    await client.markRead('abc')

    const headers = fetchMock.mock.calls.map(([, init]) => init?.headers)
    expect(headers).toEqual([{}, { 'Content-Type': 'application/json' }])
  })
})
