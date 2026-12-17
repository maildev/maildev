import { describe, it, expect } from 'vitest'
import { parseSearch, matchesSearch } from '../utils/search.js'
import type { Attachment, Email } from '../types/index.js'

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date('2026-01-15T12:00:00.000Z'),
    read: false,
    subject: '',
    source: '',
    size: 0,
    sizeHuman: '0 B',
    from: [],
    to: [],
    headers: {},
    attachments: [],
    envelope: { from: { address: 'sender@example.com' }, to: [] },
    ...overrides,
  }
}

function matches(search: string, email: Email): boolean {
  return matchesSearch(email, parseSearch(search))
}

const attachment: Attachment = {
  filename: 'report.pdf',
  generatedFileName: 'd41d8cd98f00b204e9800998ecf8427e.pdf',
  contentType: 'application/pdf',
  contentDisposition: 'attachment',
}

describe('parseSearch', () => {
  it('returns no terms for an empty search', () => {
    expect(parseSearch('')).toEqual([])
  })

  it('returns no terms for a whitespace-only search', () => {
    expect(parseSearch('   \t ')).toEqual([])
  })

  it('parses a bare word as a plain text term on any field', () => {
    expect(parseSearch('welcome')).toEqual([{ negated: false, field: 'any', text: 'welcome' }])
  })

  it('splits terms on whitespace and keeps their order', () => {
    expect(parseSearch('welcome invoice')).toEqual([
      { negated: false, field: 'any', text: 'welcome' },
      { negated: false, field: 'any', text: 'invoice' },
    ])
  })

  it('keeps a double-quoted phrase together as one term', () => {
    expect(parseSearch('"password reset"')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('takes a quoted phrase as the value of an operator', () => {
    expect(parseSearch('subject:"password reset"')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('extends an unclosed quote to the end of the search', () => {
    expect(parseSearch('"password reset')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('treats a term starting with a quote as plain text even when it contains an operator', () => {
    expect(parseSearch('"from:alice"')).toEqual([
      { negated: false, field: 'any', text: 'from:alice' },
    ])
  })

  it('negates a term with a leading minus', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('negates a quoted phrase with a leading minus', () => {
    expect(parseSearch('-"password reset"')).toEqual([
      { negated: true, field: 'any', text: 'password reset' },
    ])
  })

  it('treats a minus on its own as plain text', () => {
    expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
  })

  it('recognises operator names regardless of case', () => {
    expect(parseSearch('FROM:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('reads an is: value regardless of case', () => {
    expect(parseSearch('is:READ')).toEqual([{ negated: false, field: 'read', read: true }])
  })

  it('parses is:read as read true', () => {
    expect(parseSearch('is:read')).toEqual([{ negated: false, field: 'read', read: true }])
  })

  it('parses is:unread as read false', () => {
    expect(parseSearch('is:unread')).toEqual([{ negated: false, field: 'read', read: false }])
  })

  it('parses has:attachment as an attachment term', () => {
    expect(parseSearch('has:attachment')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('reads a size without a unit as bytes', () => {
    expect(parseSearch('larger:100')).toEqual([{ negated: false, field: 'larger', bytes: 100 }])
  })

  it('reads kb as 1024 bytes', () => {
    expect(parseSearch('larger:1kb')).toEqual([{ negated: false, field: 'larger', bytes: 1024 }])
  })

  it('reads mb as 1024 kb', () => {
    expect(parseSearch('smaller:1mb')).toEqual([
      { negated: false, field: 'smaller', bytes: 1048576 },
    ])
  })

  it('reads size units regardless of case', () => {
    expect(parseSearch('larger:2KB')).toEqual([{ negated: false, field: 'larger', bytes: 2048 }])
  })

  it('treats a size with a decimal point as plain text', () => {
    expect(parseSearch('larger:1.5kb')).toEqual([
      { negated: false, field: 'any', text: 'larger:1.5kb' },
    ])
  })

  it('treats a size with an unknown unit as plain text', () => {
    expect(parseSearch('smaller:10gb')).toEqual([
      { negated: false, field: 'any', text: 'smaller:10gb' },
    ])
  })

  it('treats an unknown operator as plain text', () => {
    expect(parseSearch('foo:bar')).toEqual([{ negated: false, field: 'any', text: 'foo:bar' }])
  })

  it('treats a URL as plain text', () => {
    expect(parseSearch('https://example.com')).toEqual([
      { negated: false, field: 'any', text: 'https://example.com' },
    ])
  })

  it('treats an operator with an empty value as plain text', () => {
    expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
  })

  it('treats an is: value other than read or unread as plain text', () => {
    expect(parseSearch('is:maybe')).toEqual([{ negated: false, field: 'any', text: 'is:maybe' }])
  })

  it('treats a date that is not a real calendar day as plain text', () => {
    expect(parseSearch('before:2026-02-30')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-02-30' },
    ])
  })

  it('treats a date not written as YYYY-MM-DD as plain text', () => {
    expect(parseSearch('before:2026-1-5')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-1-5' },
    ])
  })

  it('keeps each term negation independent of the others', () => {
    expect(parseSearch('welcome -is:read')).toEqual([
      { negated: false, field: 'any', text: 'welcome' },
      { negated: true, field: 'read', read: true },
    ])
  })

  it('never throws on stray punctuation', () => {
    for (const input of [':', '"', '-"', ':::', '"-', 'from:"']) {
      expect(() => parseSearch(input)).not.toThrow()
    }
  })
})

describe('matchesSearch', () => {
  describe('combining terms', () => {
    it('matches every email when there are no terms', () => {
      expect(matchesSearch(makeEmail(), [])).toBe(true)
    })

    it('matches every email for a whitespace-only search', () => {
      expect(matches('   ', makeEmail({ subject: 'anything' }))).toBe(true)
    })

    it('requires every term to match', () => {
      const email = makeEmail({ subject: 'welcome' })
      expect(matches('welcome invoice', email)).toBe(false)
      expect(matches('welcome', email)).toBe(true)
    })

    it('lets terms on different fields combine', () => {
      const email = makeEmail({
        subject: 'welcome',
        from: [{ address: 'alice@example.com' }],
      })
      expect(matches('welcome from:alice', email)).toBe(true)
      expect(matches('welcome from:bob', email)).toBe(false)
    })
  })

  describe('plain text terms', () => {
    it('matches the subject', () => {
      expect(matches('welcome', makeEmail({ subject: 'Welcome aboard' }))).toBe(true)
    })

    it('matches the From address', () => {
      const email = makeEmail({ from: [{ address: 'alice@example.com' }] })
      expect(matches('alice', email)).toBe(true)
    })

    it('matches the From display name', () => {
      const email = makeEmail({ from: [{ address: 'x@example.com', name: 'Jordan Doe' }] })
      expect(matches('jordan', email)).toBe(true)
    })

    it('matches a To address', () => {
      const email = makeEmail({ to: [{ address: 'bob@example.com' }] })
      expect(matches('bob', email)).toBe(true)
    })

    it('matches a Cc address', () => {
      const email = makeEmail({ cc: [{ address: 'carol@example.com' }] })
      expect(matches('carol', email)).toBe(true)
    })

    it('matches the plain text body', () => {
      const email = makeEmail({ text: 'Please click unsubscribe below.' })
      expect(matches('unsubscribe', email)).toBe(true)
    })

    it('does not match text that appears only in the HTML body', () => {
      const email = makeEmail({ html: '<p>unsubscribe</p>' })
      expect(matches('unsubscribe', email)).toBe(false)
    })

    it('matches text anywhere inside a field', () => {
      expect(matches('come', makeEmail({ subject: 'Welcome' }))).toBe(true)
    })

    it('ignores case when matching text', () => {
      expect(matches('WELCOME', makeEmail({ subject: 'welcome' }))).toBe(true)
      expect(matches('welcome', makeEmail({ subject: 'WELCOME' }))).toBe(true)
    })

    it('does not match text absent from every field', () => {
      const email = makeEmail({
        subject: 'hello',
        from: [{ address: 'alice@example.com' }],
        to: [{ address: 'bob@example.com' }],
        text: 'body',
      })
      expect(matches('goodbye', email)).toBe(false)
    })
  })

  describe('operators', () => {
    it('from: matches the From address', () => {
      const email = makeEmail({ from: [{ address: 'alice@example.com' }] })
      expect(matches('from:alice', email)).toBe(true)
    })

    it('from: matches the From display name', () => {
      const email = makeEmail({ from: [{ address: 'x@example.com', name: 'Alice Smith' }] })
      expect(matches('from:smith', email)).toBe(true)
    })

    it('from: ignores To and Cc entries', () => {
      const email = makeEmail({
        from: [{ address: 'sender@example.com' }],
        to: [{ address: 'alice@example.com' }],
        cc: [{ address: 'alice@example.org' }],
      })
      expect(matches('from:alice', email)).toBe(false)
    })

    it('to: matches a To entry', () => {
      const email = makeEmail({ to: [{ address: 'bob@example.com' }] })
      expect(matches('to:bob', email)).toBe(true)
    })

    it('to: matches a Cc entry', () => {
      const email = makeEmail({ cc: [{ address: 'bob@example.com' }] })
      expect(matches('to:bob', email)).toBe(true)
    })

    it('to: matches a To display name', () => {
      const email = makeEmail({ to: [{ address: 'x@example.com', name: 'Bob Jones' }] })
      expect(matches('to:jones', email)).toBe(true)
    })

    it('to: ignores the From address', () => {
      const email = makeEmail({ from: [{ address: 'bob@example.com' }] })
      expect(matches('to:bob', email)).toBe(false)
    })

    it('subject: matches the subject', () => {
      expect(matches('subject:invoice', makeEmail({ subject: 'Your invoice' }))).toBe(true)
    })

    it('subject: does not match the body', () => {
      expect(matches('subject:invoice', makeEmail({ text: 'Your invoice' }))).toBe(false)
    })

    it('body: matches the plain text body', () => {
      expect(matches('body:unsubscribe', makeEmail({ text: 'Click unsubscribe' }))).toBe(true)
    })

    it('body: does not match the subject', () => {
      expect(matches('body:unsubscribe', makeEmail({ subject: 'unsubscribe' }))).toBe(false)
    })

    it('is:read matches read emails', () => {
      expect(matches('is:read', makeEmail({ read: true }))).toBe(true)
    })

    it('is:read does not match unread emails', () => {
      expect(matches('is:read', makeEmail({ read: false }))).toBe(false)
    })

    it('is:unread matches unread emails', () => {
      expect(matches('is:unread', makeEmail({ read: false }))).toBe(true)
    })

    it('is:unread does not match read emails', () => {
      expect(matches('is:unread', makeEmail({ read: true }))).toBe(false)
    })

    it('has:attachment does not match an email without attachments', () => {
      expect(matches('has:attachment', makeEmail({ attachments: [] }))).toBe(false)
    })

    it('has:attachment matches an email with at least one attachment', () => {
      expect(matches('has:attachment', makeEmail({ attachments: [attachment] }))).toBe(true)
    })
  })

  describe('sizes', () => {
    it('larger: is strictly larger, so an email of exactly the size does not match', () => {
      expect(matches('larger:100kb', makeEmail({ size: 102400 }))).toBe(false)
    })

    it('larger: matches one byte above the size', () => {
      expect(matches('larger:100kb', makeEmail({ size: 102401 }))).toBe(true)
    })

    it('larger: does not match one byte below the size', () => {
      expect(matches('larger:100kb', makeEmail({ size: 102399 }))).toBe(false)
    })

    it('smaller: is strictly smaller, so an email of exactly the size does not match', () => {
      expect(matches('smaller:1mb', makeEmail({ size: 1048576 }))).toBe(false)
    })

    it('smaller: matches one byte below the size', () => {
      expect(matches('smaller:1mb', makeEmail({ size: 1048575 }))).toBe(true)
    })

    it('smaller: does not match one byte above the size', () => {
      expect(matches('smaller:1mb', makeEmail({ size: 1048577 }))).toBe(false)
    })

    it('a size without a unit is compared in bytes', () => {
      expect(matches('larger:100', makeEmail({ size: 101 }))).toBe(true)
      expect(matches('larger:100', makeEmail({ size: 100 }))).toBe(false)
    })

    it('combines a larger and a smaller bound into a range', () => {
      const search = 'larger:1kb smaller:2kb'
      expect(matches(search, makeEmail({ size: 1500 }))).toBe(true)
      expect(matches(search, makeEmail({ size: 2048 }))).toBe(false)
      expect(matches(search, makeEmail({ size: 1024 }))).toBe(false)
    })
  })

  describe('dates', () => {
    it('before: excludes an email received at the start of the given UTC day', () => {
      const email = makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') })
      expect(matches('before:2026-01-31', email)).toBe(false)
    })

    it('before: matches an email one millisecond before the given UTC day', () => {
      const email = makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') })
      expect(matches('before:2026-01-31', email)).toBe(true)
    })

    it('after: includes an email received at the start of the given UTC day', () => {
      const email = makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') })
      expect(matches('after:2026-01-31', email)).toBe(true)
    })

    it('after: excludes an email one millisecond before the given UTC day', () => {
      const email = makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') })
      expect(matches('after:2026-01-31', email)).toBe(false)
    })

    it('uses UTC calendar days for the date comparison', () => {
      const email = makeEmail({ time: new Date('2026-01-31T23:30:00.000Z') })
      expect(matches('before:2026-02-01', email)).toBe(true)
      expect(matches('after:2026-02-01', email)).toBe(false)
      expect(matches('after:2026-01-31', email)).toBe(true)
    })

    it('combines after and before into a window of whole days', () => {
      const search = 'after:2026-01-31 before:2026-02-01'
      expect(matches(search, makeEmail({ time: new Date('2026-01-31T12:00:00.000Z') }))).toBe(true)
      expect(matches(search, makeEmail({ time: new Date('2026-02-01T00:00:00.000Z') }))).toBe(false)
      expect(matches(search, makeEmail({ time: new Date('2026-01-30T12:00:00.000Z') }))).toBe(false)
    })
  })

  describe('negation', () => {
    it('-from: excludes emails from the address', () => {
      const email = makeEmail({ from: [{ address: 'alice@example.com' }] })
      expect(matches('-from:alice', email)).toBe(false)
    })

    it('-from: keeps emails from other addresses', () => {
      const email = makeEmail({ from: [{ address: 'bob@example.com' }] })
      expect(matches('-from:alice', email)).toBe(true)
    })

    it('-"password reset" excludes emails containing the phrase', () => {
      const email = makeEmail({ subject: 'Password reset link' })
      expect(matches('-"password reset"', email)).toBe(false)
    })

    it('-"password reset" keeps emails without the whole phrase', () => {
      const email = makeEmail({ subject: 'Reset your password' })
      expect(matches('-"password reset"', email)).toBe(true)
    })

    it('-is:read excludes read emails', () => {
      expect(matches('-is:read', makeEmail({ read: true }))).toBe(false)
    })

    it('a negated term does not change how the other terms match', () => {
      const search = 'invoice -from:alice'
      expect(
        matches(search, makeEmail({ subject: 'Invoice 7', from: [{ address: 'bob@example.com' }] }))
      ).toBe(true)
      expect(
        matches(
          search,
          makeEmail({ subject: 'Invoice 7', from: [{ address: 'alice@example.com' }] })
        )
      ).toBe(false)
      expect(
        matches(search, makeEmail({ subject: 'Receipt', from: [{ address: 'bob@example.com' }] }))
      ).toBe(false)
    })
  })

  describe('quoting and literal text', () => {
    it('a quoted phrase needs the whole phrase in order', () => {
      expect(matches('"password reset"', makeEmail({ subject: 'Password reset link' }))).toBe(true)
      expect(matches('"password reset"', makeEmail({ subject: 'reset your password' }))).toBe(false)
    })

    it('subject:"password reset" matches the phrase in the subject', () => {
      expect(matches('subject:"password reset"', makeEmail({ subject: 'password reset' }))).toBe(
        true
      )
    })

    it('subject:"password reset" does not match the phrase in the body', () => {
      expect(matches('subject:"password reset"', makeEmail({ text: 'password reset' }))).toBe(false)
    })

    it('an unclosed quote matches its text up to the end of the search', () => {
      const email = makeEmail({ subject: 'Welcome: password reset' })
      expect(matches('welcome "password reset', email)).toBe(true)
    })

    it('a quoted term that starts with an operator name is literal text', () => {
      const withLiteral = makeEmail({ subject: 'see from:alice' })
      const fromAlice = makeEmail({ from: [{ address: 'alice@example.com' }] })
      expect(matches('"from:alice"', withLiteral)).toBe(true)
      expect(matches('"from:alice"', fromAlice)).toBe(false)
    })

    it('a lone minus matches a literal minus sign', () => {
      expect(matches('-', makeEmail({ subject: 'Re - invoice' }))).toBe(true)
      expect(matches('-', makeEmail({ subject: 'Re invoice' }))).toBe(false)
    })

    it('an unknown operator matches its literal text', () => {
      expect(matches('foo:bar', makeEmail({ subject: 'foo:bar' }))).toBe(true)
      expect(matches('foo:bar', makeEmail({ subject: 'foo' }))).toBe(false)
    })

    it('a URL matches its literal text', () => {
      expect(
        matches('https://example.com', makeEmail({ text: 'See https://example.com now' }))
      ).toBe(true)
      expect(
        matches('https://example.com', makeEmail({ text: 'See https://example.org now' }))
      ).toBe(false)
    })

    it('a size with an invalid value matches its literal text, not a size', () => {
      expect(matches('larger:huge', makeEmail({ subject: 'larger:huge' }))).toBe(true)
      expect(matches('larger:huge', makeEmail({ subject: 'nothing', size: 10000000 }))).toBe(false)
    })

    it('a date that is not a real calendar day matches its literal text, not a date', () => {
      expect(matches('before:2026-02-30', makeEmail({ subject: 'before:2026-02-30' }))).toBe(true)
      const early = makeEmail({ time: new Date('2026-01-01T00:00:00.000Z') })
      expect(matches('before:2026-02-30', early)).toBe(false)
    })

    it('is: with a value other than read or unread matches its literal text', () => {
      expect(matches('is:maybe', makeEmail({ subject: 'is:maybe' }))).toBe(true)
      expect(matches('is:maybe', makeEmail({ read: true }))).toBe(false)
    })
  })
})
