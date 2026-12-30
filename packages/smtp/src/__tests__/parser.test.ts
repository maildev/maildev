import { describe, it, expect } from 'vitest'
import { calculateBcc } from '@maildev/core'
import { parseEmailBuffer } from '../parser.js'

it('generates plain text for HTML-only mail', async () => {
  const parsed = await parseEmailBuffer('Content-Type: text/html\r\n\r\n<p>Release <b>candidate</b></p>')
  expect(parsed.text?.trim()).toBe('Release candidate')
})

describe('parseEmailBuffer priority', () => {
  it.each([
    ['X-Priority: 1', 'high'],
    ['Priority: normal', 'normal'],
    ['Importance: low', 'low'],
    ['Subject: no priority', undefined],
  ])('reads the normalized priority for %s', async (header, expected) => {
    const parsed = await parseEmailBuffer(`${header}\r\n\r\nhello`)
    expect(parsed.priority).toBe(expected)
  })
})

describe('parseEmailBuffer attachment contentId', () => {
  it('stores the bare contentId stripped of the Content-ID angle brackets', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>')
    const raw = [
      'From: sender@example.com',
      'To: recipient@example.com',
      'Subject: inline svg',
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="b"',
      '',
      '--b',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<html><body><img src="cid:logo@maildev.test" alt="svg"></body></html>',
      '--b',
      'Content-Type: image/svg+xml',
      'Content-Disposition: inline',
      'Content-ID: <logo@maildev.test>',
      'Content-Transfer-Encoding: base64',
      '',
      svg.toString('base64'),
      '--b--',
      '',
    ].join('\r\n')

    const parsed = await parseEmailBuffer(raw)

    const attachments = parsed.attachments ?? []
    expect(attachments).toHaveLength(1)
    expect(attachments[0]!.contentId).toBe('logo@maildev.test')
  })

  it('keeps a bare contentId unchanged', async () => {
    const raw = [
      'From: sender@example.com',
      'To: recipient@example.com',
      'Subject: inline png',
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="b"',
      '',
      '--b',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<html><body><img src="cid:logo" alt="png"></body></html>',
      '--b',
      'Content-Type: image/png',
      'Content-Disposition: inline',
      'Content-ID: logo',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('png').toString('base64'),
      '--b--',
      '',
    ].join('\r\n')

    const parsed = await parseEmailBuffer(raw)

    const attachments = parsed.attachments ?? []
    expect(attachments).toHaveLength(1)
    expect(attachments[0]!.contentId).toBe('logo')
  })
})

describe('parseEmailBuffer replyTo', () => {
  it('maps Reply-To as an address list, distinct from In-Reply-To', async () => {
    const raw = [
      'From: Sender <sender@example.com>',
      'To: Recipient <recipient@example.com>',
      'Reply-To: Support <replies@example.com>, backup@example.com',
      'In-Reply-To: <prev@example.com>',
      'Subject: hello',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'body',
      '',
    ].join('\r\n')

    const parsed = await parseEmailBuffer(raw)

    expect(parsed.replyTo).toEqual([
      { address: 'replies@example.com', name: 'Support' },
      { address: 'backup@example.com', name: '' },
    ])
    expect(parsed.inReplyTo).toBe('<prev@example.com>')
  })

  it('leaves replyTo unset when the header is absent', async () => {
    const raw = [
      'From: sender@example.com',
      'To: recipient@example.com',
      'Subject: no reply-to',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'body',
      '',
    ].join('\r\n')

    const parsed = await parseEmailBuffer(raw)

    expect(parsed.replyTo).toBeUndefined()
    expect(parsed.inReplyTo).toBeUndefined()
  })
})

it('keeps visible group members out of calculated Bcc', async () => {
  const parsed = await parseEmailBuffer(
    'To: Team: Alice <alice@example.com>, Bob <bob@example.com>;\r\nCc: Review: carol@example.com;\r\n\r\nHi'
  )
  const envelope = ['alice@example.com', 'bob@example.com', 'carol@example.com', 'blind@example.com']

  expect(calculateBcc(envelope, parsed.to ?? [], parsed.cc)).toEqual([{ address: 'blind@example.com', name: '' }])
  expect(parsed.to).toEqual([
    { address: 'alice@example.com', name: 'Alice' },
    { address: 'bob@example.com', name: 'Bob' },
  ])
  expect(parsed.cc).toEqual([{ address: 'carol@example.com', name: '' }])
})

it('keeps the name of an empty group', async () => {
  const parsed = await parseEmailBuffer('To: undisclosed-recipients:;\r\n\r\nHi')

  expect(parsed.to).toEqual([{ address: '', name: 'undisclosed-recipients' }])
})
