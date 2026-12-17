import { describe, it, expect } from 'vitest'
import { parseSearch, matchesSearch } from '../utils/search.js'
import type { Email } from '../types/index.js'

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

function matches(email: Email, search: string): boolean {
  return matchesSearch(email, parseSearch(search))
}

describe('parseSearch', () => {
  it('should return no terms for an empty search', () => {
    expect(parseSearch('')).toEqual([])
  })

  it('should return no terms for a whitespace-only search', () => {
    expect(parseSearch('   \t  ')).toEqual([])
  })

  it('should parse a bare word as a plain text term', () => {
    expect(parseSearch('welcome')).toEqual([{ negated: false, field: 'any', text: 'welcome' }])
  })

  it('should split terms on whitespace', () => {
    expect(parseSearch('one   two')).toEqual([
      { negated: false, field: 'any', text: 'one' },
      { negated: false, field: 'any', text: 'two' },
    ])
  })

  it.each(['from', 'to', 'subject', 'body'] as const)('should parse the %s operator', (field) => {
    expect(parseSearch(`${field}:alice`)).toEqual([{ negated: false, field, text: 'alice' }])
  })

  it('should parse is:read and is:unread', () => {
    expect(parseSearch('is:read')).toEqual([{ negated: false, field: 'read', read: true }])
    expect(parseSearch('is:unread')).toEqual([{ negated: false, field: 'read', read: false }])
  })

  it('should parse has:attachment', () => {
    expect(parseSearch('has:attachment')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('should treat operator names, is: values, has: values and units as case-insensitive', () => {
    expect(parseSearch('FROM:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
    expect(parseSearch('IS:READ')).toEqual([{ negated: false, field: 'read', read: true }])
    expect(parseSearch('Has:Attachment')).toEqual([{ negated: false, field: 'attachment' }])
    expect(parseSearch('LARGER:1KB')).toEqual([{ negated: false, field: 'larger', bytes: 1024 }])
  })

  it('should read a size without a unit as bytes', () => {
    expect(parseSearch('larger:500')).toEqual([{ negated: false, field: 'larger', bytes: 500 }])
  })

  it('should read the b unit as bytes', () => {
    expect(parseSearch('smaller:500b')).toEqual([{ negated: false, field: 'smaller', bytes: 500 }])
  })

  it('should read 1 kb as 1024 bytes', () => {
    expect(parseSearch('larger:1kb')).toEqual([{ negated: false, field: 'larger', bytes: 1024 }])
  })

  it('should read 100kb as 102400 bytes', () => {
    expect(parseSearch('larger:100kb')).toEqual([
      { negated: false, field: 'larger', bytes: 102400 },
    ])
  })

  it('should read 1 mb as 1024 kb', () => {
    expect(parseSearch('smaller:1mb')).toEqual([
      { negated: false, field: 'smaller', bytes: 1024 * 1024 },
    ])
  })

  it('should parse before: as the start of that day in UTC', () => {
    expect(parseSearch('before:2026-01-31')).toEqual([
      { negated: false, field: 'before', time: Date.UTC(2026, 0, 31) },
    ])
  })

  it('should parse after: as the start of that day in UTC', () => {
    expect(parseSearch('after:2026-01-31')).toEqual([
      { negated: false, field: 'after', time: Date.UTC(2026, 0, 31) },
    ])
  })

  it('should keep whitespace together inside double quotes', () => {
    expect(parseSearch('"password reset"')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('should keep a quoted operator value together', () => {
    expect(parseSearch('subject:"password reset"')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('should extend a missing closing quote to the end of the search', () => {
    expect(parseSearch('"password reset now')).toEqual([
      { negated: false, field: 'any', text: 'password reset now' },
    ])
  })

  it('should extend a missing closing quote in an operator value to the end of the search', () => {
    expect(parseSearch('subject:"password reset')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('should treat a term that starts with a quote as plain text even if it looks like an operator', () => {
    expect(parseSearch('"from:alice"')).toEqual([
      { negated: false, field: 'any', text: 'from:alice' },
    ])
  })

  it('should negate a term with a leading dash', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('should negate a quoted term', () => {
    expect(parseSearch('-"password reset"')).toEqual([
      { negated: true, field: 'any', text: 'password reset' },
    ])
  })

  it('should negate a plain word', () => {
    expect(parseSearch('-spam')).toEqual([{ negated: true, field: 'any', text: 'spam' }])
  })

  it('should negate is:read', () => {
    expect(parseSearch('-is:read')).toEqual([{ negated: true, field: 'read', read: true }])
  })

  it('should treat a lone dash as plain text that is not negated', () => {
    expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
  })

  it('should treat a term with an unknown operator as plain text', () => {
    expect(parseSearch('https://example.com')).toEqual([
      { negated: false, field: 'any', text: 'https://example.com' },
    ])
  })

  it('should treat a term with an empty value as plain text', () => {
    expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
  })

  it('should treat an unknown is: value as plain text', () => {
    expect(parseSearch('is:starred')).toEqual([
      { negated: false, field: 'any', text: 'is:starred' },
    ])
  })

  it('should treat an unknown has: value as plain text', () => {
    expect(parseSearch('has:picture')).toEqual([
      { negated: false, field: 'any', text: 'has:picture' },
    ])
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
    expect(parseSearch('larger:5gb')).toEqual([
      { negated: false, field: 'any', text: 'larger:5gb' },
    ])
  })

  it('should treat a calendar date that does not exist as plain text', () => {
    expect(parseSearch('before:2026-02-30')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-02-30' },
    ])
  })

  it('should treat a malformed date as plain text', () => {
    expect(parseSearch('after:tomorrow')).toEqual([
      { negated: false, field: 'any', text: 'after:tomorrow' },
    ])
  })

  it('should keep a negated invalid operator as negated plain text', () => {
    expect(parseSearch('-larger:huge')).toEqual([
      { negated: true, field: 'any', text: 'larger:huge' },
    ])
  })

  it('should not throw on odd input', () => {
    expect(() => parseSearch('"')).not.toThrow()
    expect(() => parseSearch('-"')).not.toThrow()
    expect(() => parseSearch(':::')).not.toThrow()
  })
})

describe('matchesSearch', () => {
  it('should match every email when there are no terms', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
  })

  it('should match every email for an empty search', () => {
    expect(matches(makeEmail(), '')).toBe(true)
  })

  describe('plain text', () => {
    it('should match text in the subject', () => {
      expect(matches(makeEmail({ subject: 'Welcome aboard' }), 'welcome')).toBe(true)
    })

    it('should match text in a From address', () => {
      expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), 'alice')).toBe(true)
    })

    it('should match text in a From display name', () => {
      expect(
        matches(makeEmail({ from: [{ address: 'a@example.com', name: 'Alice Smith' }] }), 'smith')
      ).toBe(true)
    })

    it('should match text in a To address', () => {
      expect(matches(makeEmail({ to: [{ address: 'bob@example.com' }] }), 'bob')).toBe(true)
    })

    it('should match text in a Cc address', () => {
      expect(matches(makeEmail({ cc: [{ address: 'carol@example.com' }] }), 'carol')).toBe(true)
    })

    it('should match text in the plain text body', () => {
      expect(matches(makeEmail({ text: 'please unsubscribe here' }), 'unsubscribe')).toBe(true)
    })

    it('should not match text that appears only in the html body', () => {
      expect(matches(makeEmail({ html: '<p>onlyinhtml</p>' }), 'onlyinhtml')).toBe(false)
    })

    it('should match anywhere in the field', () => {
      expect(matches(makeEmail({ subject: 'Your invoice is ready' }), 'voice is rea')).toBe(true)
    })

    it('should be case-insensitive for the search text', () => {
      expect(matches(makeEmail({ subject: 'Welcome' }), 'WELCOME')).toBe(true)
    })

    it('should be case-insensitive for the field text', () => {
      expect(matches(makeEmail({ subject: 'WELCOME' }), 'welcome')).toBe(true)
    })

    it('should not match when the text is nowhere', () => {
      expect(matches(makeEmail(), 'zzzz')).toBe(false)
    })

    it('should match a quoted phrase with whitespace', () => {
      expect(matches(makeEmail({ subject: 'Password reset request' }), '"password reset"')).toBe(
        true
      )
    })

    it('should not match a quoted phrase when only the separate words are present', () => {
      expect(matches(makeEmail({ subject: 'reset your password' }), '"password reset"')).toBe(false)
    })

    it('should look for the literal text of a quoted operator', () => {
      expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), '"from:alice"')).toBe(
        false
      )
      expect(matches(makeEmail({ subject: 'about from:alice today' }), '"from:alice"')).toBe(true)
    })

    it('should look for an unknown operator as literal text', () => {
      expect(
        matches(makeEmail({ text: 'visit https://example.com now' }), 'https://example.com')
      ).toBe(true)
      expect(matches(makeEmail({ text: 'visit example.com now' }), 'https://example.com')).toBe(
        false
      )
    })

    it('should look for an invalid size as literal text', () => {
      expect(matches(makeEmail({ subject: 'larger:huge' }), 'larger:huge')).toBe(true)
      expect(matches(makeEmail({ size: 5 }), 'larger:huge')).toBe(false)
    })

    it('should look for an impossible date as literal text', () => {
      expect(matches(makeEmail({ subject: 'before:2026-02-30' }), 'before:2026-02-30')).toBe(true)
      expect(matches(makeEmail(), 'before:2026-02-30')).toBe(false)
    })
  })

  describe('from:', () => {
    it('should match the address of a From entry', () => {
      expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), 'from:alice')).toBe(
        true
      )
    })

    it('should match the display name of a From entry', () => {
      expect(
        matches(makeEmail({ from: [{ address: 'x@example.com', name: 'Alice' }] }), 'from:alice')
      ).toBe(true)
    })

    it('should not match a recipient', () => {
      expect(matches(makeEmail({ to: [{ address: 'alice@example.com' }] }), 'from:alice')).toBe(
        false
      )
    })

    it('should not match the subject', () => {
      expect(matches(makeEmail({ subject: 'alice' }), 'from:alice')).toBe(false)
    })

    it('should be case-insensitive', () => {
      expect(matches(makeEmail({ from: [{ address: 'Alice@Example.com' }] }), 'FROM:ALICE')).toBe(
        true
      )
    })
  })

  describe('to:', () => {
    it('should match the address of a To entry', () => {
      expect(matches(makeEmail({ to: [{ address: 'bob@example.com' }] }), 'to:bob')).toBe(true)
    })

    it('should match the display name of a To entry', () => {
      expect(
        matches(makeEmail({ to: [{ address: 'x@example.com', name: 'Bob' }] }), 'to:bob')
      ).toBe(true)
    })

    it('should match a Cc entry', () => {
      expect(matches(makeEmail({ cc: [{ address: 'bob@example.com' }] }), 'to:bob')).toBe(true)
    })

    it('should match the display name of a Cc entry', () => {
      expect(
        matches(makeEmail({ cc: [{ address: 'x@example.com', name: 'Bob' }] }), 'to:bob')
      ).toBe(true)
    })

    it('should not match a From entry', () => {
      expect(matches(makeEmail({ from: [{ address: 'bob@example.com' }] }), 'to:bob')).toBe(false)
    })
  })

  describe('subject:', () => {
    it('should match text in the subject', () => {
      expect(matches(makeEmail({ subject: 'Monthly invoice' }), 'subject:invoice')).toBe(true)
    })

    it('should not match text only in the body', () => {
      expect(matches(makeEmail({ text: 'invoice' }), 'subject:invoice')).toBe(false)
    })

    it('should match a quoted phrase', () => {
      expect(matches(makeEmail({ subject: 'Password reset' }), 'subject:"password reset"')).toBe(
        true
      )
    })
  })

  describe('body:', () => {
    it('should match text in the plain text body', () => {
      expect(matches(makeEmail({ text: 'click to unsubscribe' }), 'body:unsubscribe')).toBe(true)
    })

    it('should not match text only in the subject', () => {
      expect(matches(makeEmail({ subject: 'unsubscribe' }), 'body:unsubscribe')).toBe(false)
    })

    it('should not match an email without a plain text body', () => {
      expect(matches(makeEmail(), 'body:unsubscribe')).toBe(false)
    })
  })

  describe('is:', () => {
    it('should match is:read for a read email', () => {
      expect(matches(makeEmail({ read: true }), 'is:read')).toBe(true)
    })

    it('should not match is:read for an unread email', () => {
      expect(matches(makeEmail({ read: false }), 'is:read')).toBe(false)
    })

    it('should match is:unread for an unread email', () => {
      expect(matches(makeEmail({ read: false }), 'is:unread')).toBe(true)
    })

    it('should not match is:unread for a read email', () => {
      expect(matches(makeEmail({ read: true }), 'is:unread')).toBe(false)
    })
  })

  describe('has:attachment', () => {
    const attachment = {
      filename: 'a.txt',
      generatedFileName: 'abc',
      contentType: 'text/plain',
      contentDisposition: 'attachment' as const,
    }

    it('should match an email with one attachment', () => {
      expect(matches(makeEmail({ attachments: [attachment] }), 'has:attachment')).toBe(true)
    })

    it('should not match an email without attachments', () => {
      expect(matches(makeEmail({ attachments: [] }), 'has:attachment')).toBe(false)
    })
  })

  describe('size', () => {
    it('should match larger: for a bigger email', () => {
      expect(matches(makeEmail({ size: 102401 }), 'larger:100kb')).toBe(true)
    })

    it('should not match larger: for an email of exactly that size', () => {
      expect(matches(makeEmail({ size: 102400 }), 'larger:100kb')).toBe(false)
    })

    it('should not match larger: for a smaller email', () => {
      expect(matches(makeEmail({ size: 10 }), 'larger:100kb')).toBe(false)
    })

    it('should match smaller: for a smaller email', () => {
      expect(matches(makeEmail({ size: 1048575 }), 'smaller:1mb')).toBe(true)
    })

    it('should not match smaller: for an email of exactly that size', () => {
      expect(matches(makeEmail({ size: 1048576 }), 'smaller:1mb')).toBe(false)
    })

    it('should not match smaller: for a bigger email', () => {
      expect(matches(makeEmail({ size: 2000000 }), 'smaller:1mb')).toBe(false)
    })

    it('should compare a unitless size in bytes', () => {
      expect(matches(makeEmail({ size: 501 }), 'larger:500')).toBe(true)
      expect(matches(makeEmail({ size: 500 }), 'larger:500')).toBe(false)
    })
  })

  describe('dates', () => {
    it('should match before: for an email received earlier than that day', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 30, 23, 59, 59)) })
      expect(matches(email, 'before:2026-01-31')).toBe(true)
    })

    it('should not match before: for an email received at the start of that day', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 31, 0, 0, 0)) })
      expect(matches(email, 'before:2026-01-31')).toBe(false)
    })

    it('should not match before: for an email received later on that day', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 31, 15, 0, 0)) })
      expect(matches(email, 'before:2026-01-31')).toBe(false)
    })

    it('should match after: for an email received at the start of that day', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 31, 0, 0, 0)) })
      expect(matches(email, 'after:2026-01-31')).toBe(true)
    })

    it('should match after: for an email received later on that day', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 31, 15, 0, 0)) })
      expect(matches(email, 'after:2026-01-31')).toBe(true)
    })

    it('should not match after: for an email received just before that day', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 30, 23, 59, 59)) })
      expect(matches(email, 'after:2026-01-31')).toBe(false)
    })
  })

  describe('negation', () => {
    it('should exclude emails that match the negated operator', () => {
      const email = makeEmail({ from: [{ address: 'alice@example.com' }] })
      expect(matches(email, '-from:alice')).toBe(false)
    })

    it('should keep emails that do not match the negated operator', () => {
      const email = makeEmail({ from: [{ address: 'bob@example.com' }] })
      expect(matches(email, '-from:alice')).toBe(true)
    })

    it('should negate a quoted phrase', () => {
      expect(matches(makeEmail({ subject: 'Password reset' }), '-"password reset"')).toBe(false)
      expect(matches(makeEmail({ subject: 'Welcome' }), '-"password reset"')).toBe(true)
    })

    it('should negate is:read', () => {
      expect(matches(makeEmail({ read: true }), '-is:read')).toBe(false)
      expect(matches(makeEmail({ read: false }), '-is:read')).toBe(true)
    })

    it('should negate has:attachment', () => {
      expect(matches(makeEmail({ attachments: [] }), '-has:attachment')).toBe(true)
    })

    it('should negate a size comparison', () => {
      expect(matches(makeEmail({ size: 100 }), '-larger:100')).toBe(true)
      expect(matches(makeEmail({ size: 101 }), '-larger:100')).toBe(false)
    })

    it('should negate a date comparison', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 31, 0, 0, 0)) })
      expect(matches(email, '-after:2026-01-31')).toBe(false)
      expect(matches(email, '-before:2026-01-31')).toBe(true)
    })

    it('should look for a lone dash as literal text', () => {
      expect(matches(makeEmail({ subject: 'a - b' }), '-')).toBe(true)
      expect(matches(makeEmail({ subject: 'a b' }), '-')).toBe(false)
    })
  })

  describe('combinations', () => {
    it('should require every term to match', () => {
      const email = makeEmail({ subject: 'Invoice', from: [{ address: 'alice@example.com' }] })
      expect(matches(email, 'subject:invoice from:alice')).toBe(true)
      expect(matches(email, 'subject:invoice from:bob')).toBe(false)
    })

    it('should match terms in different fields independently', () => {
      const email = makeEmail({ subject: 'Hello', text: 'world' })
      expect(matches(email, 'hello world')).toBe(true)
    })

    it('should combine a positive term with a negated term', () => {
      const email = makeEmail({ subject: 'Invoice', read: true })
      expect(matches(email, 'invoice -is:read')).toBe(false)
      expect(matches(email, 'invoice -is:unread')).toBe(true)
    })

    it('should combine a size range', () => {
      expect(matches(makeEmail({ size: 500 }), 'larger:100 smaller:1kb')).toBe(true)
      expect(matches(makeEmail({ size: 2000 }), 'larger:100 smaller:1kb')).toBe(false)
    })

    it('should combine a date range', () => {
      const inside = makeEmail({ time: new Date(Date.UTC(2026, 0, 15, 8, 0, 0)) })
      const outside = makeEmail({ time: new Date(Date.UTC(2026, 1, 15, 8, 0, 0)) })
      expect(matches(inside, 'after:2026-01-01 before:2026-02-01')).toBe(true)
      expect(matches(outside, 'after:2026-01-01 before:2026-02-01')).toBe(false)
    })

    it('should match a quoted phrase together with an operator', () => {
      const email = makeEmail({
        subject: 'Password reset',
        from: [{ address: 'alice@example.com' }],
      })
      expect(matches(email, '"password reset" from:alice')).toBe(true)
      expect(matches(email, '"password reset" from:bob')).toBe(false)
    })
  })
})
