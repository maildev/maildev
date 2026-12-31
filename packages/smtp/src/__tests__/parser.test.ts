import { describe, it, expect } from 'vitest'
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

describe('parseEmailBuffer headers', () => {
  const parseHeaders = async (...lines: string[]) => {
    const parsed = await parseEmailBuffer([...lines, '', 'hello'].join('\r\n'))
    return Object.fromEntries(parsed.headers ?? [])
  }

  it('keeps the headers that mailparser returns as objects', async () => {
    expect(
      await parseHeaders(
        'From: Angelo Pappas <angelo.pappas@fbi.gov>',
        'To: Johnny Utah <johnny.utah@fbi.gov>, Bodhi <bodhi@example.com>',
        'Subject: The ex-presidents are surfers',
        'Date: Mon, 05 Jan 2026 19:02:09 +0000',
        'Content-Type: text/plain; charset=utf-8',
        'List-Unsubscribe: <https://example.com/unsubscribe/1>, <mailto:off@example.com>',
        'List-Unsubscribe-Post: List-Unsubscribe=One-Click'
      )
    ).toMatchObject({
      from: 'Angelo Pappas <angelo.pappas@fbi.gov>',
      to: 'Johnny Utah <johnny.utah@fbi.gov>, Bodhi <bodhi@example.com>',
      subject: 'The ex-presidents are surfers',
      date: 'Mon, 05 Jan 2026 19:02:09 +0000',
      'content-type': 'text/plain; charset=utf-8',
      'list-unsubscribe': '<https://example.com/unsubscribe/1>, <mailto:off@example.com>',
      'list-unsubscribe-post': 'List-Unsubscribe=One-Click',
    })
  })

  it('unfolds long headers and decodes encoded words and UTF-8', async () => {
    const headers = await parseHeaders(
      'From: =?UTF-8?Q?J=C3=B6rg?= <joerg@example.com>',
      'Cc: Zoë <zoe@example.com>',
      'Content-Type: text/plain;',
      ' charset=utf-8'
    )
    expect(headers.from).toBe('Jörg <joerg@example.com>')
    expect(headers.cc).toBe('Zoë <zoe@example.com>')
    expect(headers['content-type']).toBe('text/plain; charset=utf-8')
  })

  it('returns every value of a repeated header', async () => {
    const headers = await parseHeaders(
      'DKIM-Signature: v=1; a=rsa-sha256; d=example.com; b=one',
      'DKIM-Signature: v=1; a=ed25519-sha256; d=example.com; b=two'
    )
    expect(headers['dkim-signature']).toEqual([
      'v=1; a=rsa-sha256; d=example.com; b=one',
      'v=1; a=ed25519-sha256; d=example.com; b=two',
    ])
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
