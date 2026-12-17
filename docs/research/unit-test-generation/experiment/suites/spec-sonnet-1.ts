import { describe, it, expect } from 'vitest'
import { parseSearch, matchesSearch } from '../utils/search.js'
import type { Attachment, Email } from '../types/index.js'

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date(Date.UTC(2026, 0, 15, 12, 0, 0)),
    read: false,
    subject: 'Hello',
    source: '/tmp/abc12345.eml',
    size: 1000,
    sizeHuman: '1 KB',
    from: [{ address: 'sender@example.com' }],
    to: [{ address: 'rcpt@example.com' }],
    headers: {},
    attachments: [],
    envelope: {
      from: { address: 'sender@example.com' },
      to: [{ address: 'rcpt@example.com' }],
    },
    ...overrides,
  }
}

const attachment: Attachment = {
  filename: 'a.txt',
  generatedFileName: 'hash',
  contentType: 'text/plain',
  contentDisposition: 'attachment',
}

function run(email: Email, search: string): boolean {
  return matchesSearch(email, parseSearch(search))
}

describe('parseSearch', () => {
  it('should return no terms for an empty search', () => {
    expect(parseSearch('')).toEqual([])
  })

  it('should return no terms for a whitespace-only search', () => {
    expect(parseSearch('  \t  ')).toEqual([])
  })

  it('should parse a bare word as plain text', () => {
    expect(parseSearch('welcome')).toEqual([{ negated: false, field: 'any', text: 'welcome' }])
  })

  it('should split terms on any run of whitespace', () => {
    expect(parseSearch('one \t  two')).toEqual([
      { negated: false, field: 'any', text: 'one' },
      { negated: false, field: 'any', text: 'two' },
    ])
  })

  it('should parse text operators into their fields', () => {
    expect(parseSearch('from:alice to:bob subject:invoice body:unsubscribe')).toEqual([
      { negated: false, field: 'from', text: 'alice' },
      { negated: false, field: 'to', text: 'bob' },
      { negated: false, field: 'subject', text: 'invoice' },
      { negated: false, field: 'body', text: 'unsubscribe' },
    ])
  })

  it('should treat operator names as case-insensitive', () => {
    expect(parseSearch('FROM:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('should parse is:read and is:unread case-insensitively', () => {
    expect(parseSearch('is:READ is:Unread')).toEqual([
      { negated: false, field: 'read', read: true },
      { negated: false, field: 'read', read: false },
    ])
  })

  it('should parse has:attachment case-insensitively', () => {
    expect(parseSearch('has:Attachment')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('should read an unsuffixed size as bytes', () => {
    expect(parseSearch('larger:5')).toEqual([{ negated: false, field: 'larger', bytes: 5 }])
  })

  it('should convert b, kb and mb units to bytes', () => {
    expect(parseSearch('larger:2b larger:100kb smaller:1mb')).toEqual([
      { negated: false, field: 'larger', bytes: 2 },
      { negated: false, field: 'larger', bytes: 102400 },
      { negated: false, field: 'smaller', bytes: 1048576 },
    ])
  })

  it('should treat size units as case-insensitive', () => {
    expect(parseSearch('larger:1KB')).toEqual([{ negated: false, field: 'larger', bytes: 1024 }])
  })

  it('should parse dates as the start of that UTC day', () => {
    expect(parseSearch('before:2026-01-31 after:2026-01-31')).toEqual([
      { negated: false, field: 'before', time: Date.UTC(2026, 0, 31) },
      { negated: false, field: 'after', time: Date.UTC(2026, 0, 31) },
    ])
  })

  it('should negate a term with a leading dash', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('should negate plain text and non-text operators', () => {
    expect(parseSearch('-spam -is:read')).toEqual([
      { negated: true, field: 'any', text: 'spam' },
      { negated: true, field: 'read', read: true },
    ])
  })

  it('should treat a lone dash as plain text', () => {
    expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
  })

  it('should keep whitespace together inside double quotes', () => {
    expect(parseSearch('"password reset"')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('should allow a quoted value after an operator', () => {
    expect(parseSearch('subject:"password reset"')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('should extend a missing closing quote to the end of the search', () => {
    expect(parseSearch('"password reset now')).toEqual([
      { negated: false, field: 'any', text: 'password reset now' },
    ])
  })

  it('should negate a quoted phrase', () => {
    expect(parseSearch('-"password reset"')).toEqual([
      { negated: true, field: 'any', text: 'password reset' },
    ])
  })

  it('should treat a term that starts with a quote as plain text even if it looks like an operator', () => {
    expect(parseSearch('"from:alice"')).toEqual([
      { negated: false, field: 'any', text: 'from:alice' },
    ])
  })

  it('should treat an unknown operator as plain text', () => {
    expect(parseSearch('https://example.com')).toEqual([
      { negated: false, field: 'any', text: 'https://example.com' },
    ])
  })

  it('should treat an empty operator value as plain text', () => {
    expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
  })

  it('should treat an invalid is: value as plain text', () => {
    expect(parseSearch('is:maybe')).toEqual([{ negated: false, field: 'any', text: 'is:maybe' }])
  })

  it('should treat an invalid has: value as plain text', () => {
    expect(parseSearch('has:wings')).toEqual([{ negated: false, field: 'any', text: 'has:wings' }])
  })

  it('should treat a non-numeric size as plain text', () => {
    expect(parseSearch('larger:huge')).toEqual([
      { negated: false, field: 'any', text: 'larger:huge' },
    ])
  })

  it('should treat a fractional size as plain text', () => {
    expect(parseSearch('larger:1.5kb')).toEqual([
      { negated: false, field: 'any', text: 'larger:1.5kb' },
    ])
  })

  it('should treat a size with an unknown unit as plain text', () => {
    expect(parseSearch('smaller:5gb')).toEqual([
      { negated: false, field: 'any', text: 'smaller:5gb' },
    ])
  })

  it('should treat a nonexistent calendar date as plain text', () => {
    expect(parseSearch('before:2026-02-30')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-02-30' },
    ])
  })

  it('should treat a malformed date as plain text', () => {
    expect(parseSearch('after:31-01-2026')).toEqual([
      { negated: false, field: 'any', text: 'after:31-01-2026' },
    ])
  })

  it('should keep the negation on an invalid operator term as part of plain-text negation', () => {
    expect(parseSearch('-larger:huge')).toEqual([
      { negated: true, field: 'any', text: 'larger:huge' },
    ])
  })
})

describe('matchesSearch', () => {
  it('should match every email when there are no terms', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
  })

  it('should match an empty search against every email', () => {
    expect(run(makeEmail(), '')).toBe(true)
  })

  describe('plain text', () => {
    it('should match the subject', () => {
      expect(run(makeEmail({ subject: 'Welcome aboard' }), 'welcome')).toBe(true)
    })

    it('should match a From address', () => {
      expect(run(makeEmail({ from: [{ address: 'alice@example.com' }] }), 'alice')).toBe(true)
    })

    it('should match a From display name', () => {
      expect(
        run(makeEmail({ from: [{ address: 'x@example.com', name: 'Alice Smith' }] }), 'smith')
      ).toBe(true)
    })

    it('should match a To address', () => {
      expect(run(makeEmail({ to: [{ address: 'bob@example.com' }] }), 'bob')).toBe(true)
    })

    it('should match a Cc address', () => {
      expect(run(makeEmail({ cc: [{ address: 'carol@example.com' }] }), 'carol')).toBe(true)
    })

    it('should match the plain text body', () => {
      expect(run(makeEmail({ text: 'please reset it' }), 'reset')).toBe(true)
    })

    it('should not match text that appears only in the html body', () => {
      expect(run(makeEmail({ html: '<p>zebra</p>' }), 'zebra')).toBe(false)
    })

    it('should match case-insensitively', () => {
      expect(run(makeEmail({ subject: 'Welcome' }), 'WELCOME')).toBe(true)
      expect(run(makeEmail({ subject: 'WELCOME' }), 'welcome')).toBe(true)
    })

    it('should match anywhere in the field', () => {
      expect(run(makeEmail({ subject: 'xxwelcomexx' }), 'welcome')).toBe(true)
    })

    it('should not match when no field contains the text', () => {
      expect(run(makeEmail({ subject: 'Hello' }), 'invoice')).toBe(false)
    })
  })

  describe('field operators', () => {
    it('should match from: against a From address', () => {
      expect(run(makeEmail({ from: [{ address: 'alice@example.com' }] }), 'from:alice')).toBe(true)
    })

    it('should match from: against a From display name', () => {
      expect(
        run(makeEmail({ from: [{ address: 'a@example.com', name: 'Alice Smith' }] }), 'from:smith')
      ).toBe(true)
    })

    it('should not match from: against a To address', () => {
      expect(
        run(
          makeEmail({
            from: [{ address: 'sender@example.com' }],
            to: [{ address: 'alice@example.com' }],
          }),
          'from:alice'
        )
      ).toBe(false)
    })

    it('should not match from: against the subject', () => {
      expect(run(makeEmail({ subject: 'alice' }), 'from:alice')).toBe(false)
    })

    it('should match to: against a To address', () => {
      expect(run(makeEmail({ to: [{ address: 'bob@example.com' }] }), 'to:bob')).toBe(true)
    })

    it('should match to: against a To display name', () => {
      expect(
        run(makeEmail({ to: [{ address: 'b@example.com', name: 'Bobby Tables' }] }), 'to:tables')
      ).toBe(true)
    })

    it('should match to: against a Cc entry', () => {
      expect(run(makeEmail({ cc: [{ address: 'carol@example.com' }] }), 'to:carol')).toBe(true)
    })

    it('should not match to: against a From address', () => {
      expect(
        run(
          makeEmail({
            from: [{ address: 'bob@example.com' }],
            to: [{ address: 'rcpt@example.com' }],
          }),
          'to:bob'
        )
      ).toBe(false)
    })

    it('should match subject: against the subject only', () => {
      expect(run(makeEmail({ subject: 'Invoice 42' }), 'subject:invoice')).toBe(true)
      expect(run(makeEmail({ subject: 'Hello', text: 'invoice' }), 'subject:invoice')).toBe(false)
    })

    it('should match body: against the plain text body only', () => {
      expect(run(makeEmail({ text: 'click to unsubscribe' }), 'body:unsubscribe')).toBe(true)
      expect(run(makeEmail({ subject: 'unsubscribe' }), 'body:unsubscribe')).toBe(false)
    })

    it('should not match body: when the email has no plain text body', () => {
      expect(run(makeEmail(), 'body:anything')).toBe(false)
    })

    it('should match operator values case-insensitively', () => {
      expect(run(makeEmail({ subject: 'Invoice' }), 'SUBJECT:INVOICE')).toBe(true)
    })

    it('should match a quoted operator value containing whitespace', () => {
      expect(
        run(makeEmail({ subject: 'Your password reset link' }), 'subject:"password reset"')
      ).toBe(true)
      expect(run(makeEmail({ subject: 'password and reset' }), 'subject:"password reset"')).toBe(
        false
      )
    })
  })

  describe('read state and attachments', () => {
    it('should match is:read only for read emails', () => {
      expect(run(makeEmail({ read: true }), 'is:read')).toBe(true)
      expect(run(makeEmail({ read: false }), 'is:read')).toBe(false)
    })

    it('should match is:unread only for unread emails', () => {
      expect(run(makeEmail({ read: false }), 'is:unread')).toBe(true)
      expect(run(makeEmail({ read: true }), 'is:unread')).toBe(false)
    })

    it('should match has:attachment only with at least one attachment', () => {
      expect(run(makeEmail({ attachments: [attachment] }), 'has:attachment')).toBe(true)
      expect(run(makeEmail({ attachments: [] }), 'has:attachment')).toBe(false)
    })
  })

  describe('sizes', () => {
    it('should match larger: only when strictly larger', () => {
      expect(run(makeEmail({ size: 101 }), 'larger:100')).toBe(true)
      expect(run(makeEmail({ size: 100 }), 'larger:100')).toBe(false)
      expect(run(makeEmail({ size: 99 }), 'larger:100')).toBe(false)
    })

    it('should match smaller: only when strictly smaller', () => {
      expect(run(makeEmail({ size: 99 }), 'smaller:100')).toBe(true)
      expect(run(makeEmail({ size: 100 }), 'smaller:100')).toBe(false)
      expect(run(makeEmail({ size: 101 }), 'smaller:100')).toBe(false)
    })

    it('should use 1024 bytes per kb', () => {
      expect(run(makeEmail({ size: 1025 }), 'larger:1kb')).toBe(true)
      expect(run(makeEmail({ size: 1024 }), 'larger:1kb')).toBe(false)
    })

    it('should use 1024 kb per mb', () => {
      expect(run(makeEmail({ size: 1048576 }), 'smaller:1mb')).toBe(false)
      expect(run(makeEmail({ size: 1048575 }), 'smaller:1mb')).toBe(true)
    })
  })

  describe('dates', () => {
    const startOfDay = Date.UTC(2026, 0, 31)

    it('should not match before: for an email received exactly at the start of the day', () => {
      expect(run(makeEmail({ time: new Date(startOfDay) }), 'before:2026-01-31')).toBe(false)
    })

    it('should match before: one millisecond earlier', () => {
      expect(run(makeEmail({ time: new Date(startOfDay - 1) }), 'before:2026-01-31')).toBe(true)
    })

    it('should match after: for an email received exactly at the start of the day', () => {
      expect(run(makeEmail({ time: new Date(startOfDay) }), 'after:2026-01-31')).toBe(true)
    })

    it('should not match after: one millisecond earlier', () => {
      expect(run(makeEmail({ time: new Date(startOfDay - 1) }), 'after:2026-01-31')).toBe(false)
    })

    it('should match after: late on the same UTC day', () => {
      expect(
        run(makeEmail({ time: new Date(Date.UTC(2026, 0, 31, 23, 59, 59)) }), 'after:2026-01-31')
      ).toBe(true)
    })
  })

  describe('negation', () => {
    it('should invert a field match', () => {
      const email = makeEmail({ from: [{ address: 'alice@example.com' }] })
      expect(run(email, '-from:alice')).toBe(false)
      expect(run(email, '-from:zed')).toBe(true)
    })

    it('should invert is:read', () => {
      expect(run(makeEmail({ read: true }), '-is:read')).toBe(false)
      expect(run(makeEmail({ read: false }), '-is:read')).toBe(true)
    })

    it('should invert a quoted phrase', () => {
      expect(run(makeEmail({ subject: 'password reset' }), '-"password reset"')).toBe(false)
      expect(run(makeEmail({ subject: 'hello' }), '-"password reset"')).toBe(true)
    })

    it('should invert a size comparison including the boundary', () => {
      expect(run(makeEmail({ size: 100 }), '-larger:100')).toBe(true)
      expect(run(makeEmail({ size: 101 }), '-larger:100')).toBe(false)
    })

    it('should invert body: for an email without a plain text body', () => {
      expect(run(makeEmail(), '-body:foo')).toBe(true)
    })

    it('should look for a lone dash as literal text', () => {
      expect(run(makeEmail({ subject: 'a - b' }), '-')).toBe(true)
      expect(run(makeEmail({ subject: 'ab' }), '-')).toBe(false)
    })
  })

  describe('combining terms', () => {
    it('should require every term to match', () => {
      const email = makeEmail({ subject: 'Invoice', read: false })
      expect(run(email, 'invoice is:unread')).toBe(true)
      expect(run(email, 'invoice is:read')).toBe(false)
    })

    it('should combine a positive and a negated term', () => {
      const email = makeEmail({ subject: 'Invoice', from: [{ address: 'alice@example.com' }] })
      expect(run(email, 'subject:invoice -from:bob')).toBe(true)
      expect(run(email, 'subject:invoice -from:alice')).toBe(false)
    })

    it('should match terms against different fields independently', () => {
      const email = makeEmail({
        subject: 'Report',
        text: 'quarterly numbers',
        attachments: [attachment],
        size: 5000,
      })
      expect(run(email, 'subject:report body:quarterly has:attachment larger:1kb')).toBe(true)
      expect(run(email, 'subject:report body:quarterly has:attachment larger:1mb')).toBe(false)
    })
  })

  describe('literal text', () => {
    it('should search for a quoted operator as literal text', () => {
      expect(run(makeEmail({ subject: 'from:alice' }), '"from:alice"')).toBe(true)
      expect(run(makeEmail({ from: [{ address: 'alice@example.com' }] }), '"from:alice"')).toBe(
        false
      )
    })

    it('should search for an unknown operator as literal text', () => {
      expect(
        run(makeEmail({ text: 'visit https://example.com today' }), 'https://example.com')
      ).toBe(true)
      expect(run(makeEmail({ text: 'visit example.com today' }), 'https://example.com')).toBe(false)
    })

    it('should search for an invalid size as literal text', () => {
      expect(run(makeEmail({ subject: 'larger:huge' }), 'larger:huge')).toBe(true)
      expect(run(makeEmail({ subject: 'nothing' }), 'larger:huge')).toBe(false)
    })

    it('should search for an impossible date as literal text', () => {
      expect(run(makeEmail({ subject: 'before:2026-02-30' }), 'before:2026-02-30')).toBe(true)
      expect(run(makeEmail({ subject: 'nothing' }), 'before:2026-02-30')).toBe(false)
    })

    it('should match a quoted phrase only when the whitespace is kept together', () => {
      expect(run(makeEmail({ subject: 'password reset' }), '"password reset"')).toBe(true)
      expect(run(makeEmail({ subject: 'password then reset' }), '"password reset"')).toBe(false)
    })

    it('should match an unterminated quote against the rest of the search', () => {
      expect(run(makeEmail({ subject: 'password reset now' }), '"password reset now')).toBe(true)
      expect(run(makeEmail({ subject: 'password reset' }), '"password reset now')).toBe(false)
    })
  })
})
