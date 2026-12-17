import { describe, it, expect } from 'vitest'
import { matchesSearch, parseSearch } from '../utils/search.js'
import type { Address, Email } from '../types/index.js'

function addr(address: string, name?: string): Address {
  return name === undefined ? { address } : { address, name }
}

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date(Date.UTC(2026, 0, 15, 12)),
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

describe('parseSearch', () => {
  describe('blank searches', () => {
    it('returns no terms for an empty string', () => {
      expect(parseSearch('')).toEqual([])
    })

    it('returns no terms for whitespace only', () => {
      expect(parseSearch(' \t  ')).toEqual([])
    })
  })

  describe('splitting', () => {
    it('splits terms on whitespace runs', () => {
      expect(parseSearch('welcome   invoice')).toEqual([
        { negated: false, field: 'any', text: 'welcome' },
        { negated: false, field: 'any', text: 'invoice' },
      ])
    })
  })

  describe('plain text', () => {
    it('parses a bare word as a text term on any field', () => {
      expect(parseSearch('welcome')).toEqual([{ negated: false, field: 'any', text: 'welcome' }])
    })

    it('treats a lone dash as plain text, not as negation', () => {
      expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
    })
  })

  describe('field operators', () => {
    it('parses from: as a From term', () => {
      expect(parseSearch('from:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
    })

    it('parses to: as a To term', () => {
      expect(parseSearch('to:bob')).toEqual([{ negated: false, field: 'to', text: 'bob' }])
    })

    it('parses subject: as a subject term', () => {
      expect(parseSearch('subject:invoice')).toEqual([
        { negated: false, field: 'subject', text: 'invoice' },
      ])
    })

    it('parses body: as a body term', () => {
      expect(parseSearch('body:unsubscribe')).toEqual([
        { negated: false, field: 'body', text: 'unsubscribe' },
      ])
    })
  })

  describe('state and attachment operators', () => {
    it('parses is:read as read true', () => {
      expect(parseSearch('is:read')).toEqual([{ negated: false, field: 'read', read: true }])
    })

    it('parses is:unread as read false', () => {
      expect(parseSearch('is:unread')).toEqual([{ negated: false, field: 'read', read: false }])
    })

    it('parses has:attachment as an attachment term', () => {
      expect(parseSearch('has:attachment')).toEqual([{ negated: false, field: 'attachment' }])
    })
  })

  describe('sizes', () => {
    it('reads a number without a unit as bytes', () => {
      expect(parseSearch('larger:7')).toEqual([{ negated: false, field: 'larger', bytes: 7 }])
    })

    it('reads b as bytes', () => {
      expect(parseSearch('smaller:5b')).toEqual([{ negated: false, field: 'smaller', bytes: 5 }])
    })

    it('reads kb as 1024 bytes', () => {
      expect(parseSearch('larger:1kb')).toEqual([{ negated: false, field: 'larger', bytes: 1024 }])
    })

    it('reads 100kb as 102400 bytes', () => {
      expect(parseSearch('larger:100kb')).toEqual([
        { negated: false, field: 'larger', bytes: 102400 },
      ])
    })

    it('reads mb as 1024 kb, which is 1048576 bytes', () => {
      expect(parseSearch('smaller:1mb')).toEqual([
        { negated: false, field: 'smaller', bytes: 1048576 },
      ])
    })
  })

  describe('dates', () => {
    it('parses a valid before: date as a before term', () => {
      expect(parseSearch('before:2026-01-31')).toEqual([
        { negated: false, field: 'before', time: expect.any(Number) },
      ])
    })

    it('parses a valid after: date as an after term', () => {
      expect(parseSearch('after:2026-01-31')).toEqual([
        { negated: false, field: 'after', time: expect.any(Number) },
      ])
    })

    it('accepts 29 February in a leap year', () => {
      expect(parseSearch('before:2024-02-29')).toEqual([
        { negated: false, field: 'before', time: expect.any(Number) },
      ])
    })

    it('treats 29 February in a non-leap year as plain text', () => {
      expect(parseSearch('before:2026-02-29')).toEqual([
        { negated: false, field: 'any', text: 'before:2026-02-29' },
      ])
    })
  })

  describe('negation', () => {
    it('negates a field term with a leading dash', () => {
      expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
    })

    it('negates a state term with a leading dash', () => {
      expect(parseSearch('-is:read')).toEqual([{ negated: true, field: 'read', read: true }])
    })

    it('negates a quoted phrase with a leading dash', () => {
      expect(parseSearch('-"password reset"')).toEqual([
        { negated: true, field: 'any', text: 'password reset' },
      ])
    })
  })

  describe('quotes', () => {
    it('keeps whitespace inside quotes in one plain term', () => {
      expect(parseSearch('"password reset"')).toEqual([
        { negated: false, field: 'any', text: 'password reset' },
      ])
    })

    it('keeps whitespace inside quotes in one field term', () => {
      expect(parseSearch('subject:"password reset"')).toEqual([
        { negated: false, field: 'subject', text: 'password reset' },
      ])
    })

    it('extends an unclosed quote to the end of the search', () => {
      expect(parseSearch('"password reset')).toEqual([
        { negated: false, field: 'any', text: 'password reset' },
      ])
    })

    it('treats a term that starts with a quote as plain text, even if it looks like an operator', () => {
      expect(parseSearch('"from:alice"')).toEqual([
        { negated: false, field: 'any', text: 'from:alice' },
      ])
    })
  })

  describe('case', () => {
    it('ignores case in operator names', () => {
      expect(parseSearch('FROM:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
    })

    it('ignores case in is: values', () => {
      expect(parseSearch('is:READ')).toEqual([{ negated: false, field: 'read', read: true }])
    })

    it('ignores case in has: values', () => {
      expect(parseSearch('has:Attachment')).toEqual([{ negated: false, field: 'attachment' }])
    })

    it('ignores case in size units', () => {
      expect(parseSearch('larger:2KB')).toEqual([{ negated: false, field: 'larger', bytes: 2048 }])
    })
  })

  describe('invalid operators and values are plain text', () => {
    it('keeps a URL as plain text', () => {
      expect(parseSearch('https://example.com')).toEqual([
        { negated: false, field: 'any', text: 'https://example.com' },
      ])
    })

    it('keeps a size with a non-number value as plain text', () => {
      expect(parseSearch('larger:huge')).toEqual([
        { negated: false, field: 'any', text: 'larger:huge' },
      ])
    })

    it('keeps a size with a fractional value as plain text', () => {
      expect(parseSearch('larger:1.5kb')).toEqual([
        { negated: false, field: 'any', text: 'larger:1.5kb' },
      ])
    })

    it('keeps a size with an unknown unit as plain text', () => {
      expect(parseSearch('larger:1gb')).toEqual([
        { negated: false, field: 'any', text: 'larger:1gb' },
      ])
    })

    it('keeps an operator with an empty value as plain text', () => {
      expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
    })

    it('keeps an unknown operator as plain text', () => {
      expect(parseSearch('cc:alice')).toEqual([{ negated: false, field: 'any', text: 'cc:alice' }])
    })

    it('keeps an is: value other than read or unread as plain text', () => {
      expect(parseSearch('is:maybe')).toEqual([{ negated: false, field: 'any', text: 'is:maybe' }])
    })

    it('keeps a has: value other than attachment as plain text', () => {
      expect(parseSearch('has:image')).toEqual([
        { negated: false, field: 'any', text: 'has:image' },
      ])
    })
  })
})

describe('matchesSearch', () => {
  describe('empty terms', () => {
    it('matches every email when there are no terms', () => {
      expect(matchesSearch(makeEmail(), [])).toBe(true)
    })

    it('matches every email for a blank search', () => {
      expect(matches('   ', makeEmail())).toBe(true)
    })
  })

  describe('every term must match', () => {
    it('does not match when only one of two terms matches', () => {
      const email = makeEmail({ subject: 'Welcome aboard' })
      expect(matches('welcome invoice', email)).toBe(false)
    })

    it('matches when both terms match on different fields', () => {
      const email = makeEmail({ subject: 'Welcome', from: [addr('alice@example.com')] })
      expect(matches('welcome from:alice', email)).toBe(true)
    })
  })

  describe('plain text', () => {
    it('matches text in the subject, ignoring case', () => {
      const email = makeEmail({ subject: 'Welcome Home' })
      expect(matches('WELCOME', email)).toBe(true)
    })

    it('matches text anywhere inside a field', () => {
      const email = makeEmail({ subject: 'Monthly invoice' })
      expect(matches('nthly inv', email)).toBe(true)
    })

    it('matches text in the From address', () => {
      const email = makeEmail({ from: [addr('dana@example.com')] })
      expect(matches('dana', email)).toBe(true)
    })

    it('matches text in the From display name', () => {
      const email = makeEmail({ from: [addr('x@example.com', 'Dana Scully')] })
      expect(matches('scully', email)).toBe(true)
    })

    it('matches text in the To addresses', () => {
      const email = makeEmail({ to: [addr('bob@example.com')] })
      expect(matches('bob', email)).toBe(true)
    })

    it('matches text in the Cc addresses', () => {
      const email = makeEmail({ cc: [addr('carol@example.com')] })
      expect(matches('carol', email)).toBe(true)
    })

    it('matches text in the plain text body', () => {
      const email = makeEmail({ text: 'Click unsubscribe below' })
      expect(matches('unsubscribe', email)).toBe(true)
    })

    it('does not match text that is only in the HTML body', () => {
      const email = makeEmail({ html: '<p>secretword</p>' })
      expect(matches('secretword', email)).toBe(false)
    })

    it('does not match text that is nowhere in the email', () => {
      const email = makeEmail({ subject: 'Hello', text: 'World' })
      expect(matches('goodbye', email)).toBe(false)
    })
  })

  describe('from:', () => {
    it('matches the From address', () => {
      const email = makeEmail({ from: [addr('alice@example.com')] })
      expect(matches('from:alice', email)).toBe(true)
    })

    it('matches the From display name', () => {
      const email = makeEmail({ from: [addr('x@example.com', 'Alice Smith')] })
      expect(matches('from:smith', email)).toBe(true)
    })

    it('does not match text that is only in To', () => {
      const email = makeEmail({ to: [addr('alice@example.com')] })
      expect(matches('from:alice', email)).toBe(false)
    })

    it('does not match text that is only in Cc', () => {
      const email = makeEmail({ cc: [addr('alice@example.com')] })
      expect(matches('from:alice', email)).toBe(false)
    })
  })

  describe('to:', () => {
    it('matches a To address', () => {
      const email = makeEmail({ to: [addr('bob@example.com')] })
      expect(matches('to:bob', email)).toBe(true)
    })

    it('matches a Cc address', () => {
      const email = makeEmail({ cc: [addr('bob@example.com')] })
      expect(matches('to:bob', email)).toBe(true)
    })

    it('matches a To display name', () => {
      const email = makeEmail({ to: [addr('x@example.com', 'Bob Jones')] })
      expect(matches('to:jones', email)).toBe(true)
    })

    it('does not match text that is only in From', () => {
      const email = makeEmail({ from: [addr('bob@example.com')] })
      expect(matches('to:bob', email)).toBe(false)
    })
  })

  describe('subject:', () => {
    it('matches text in the subject', () => {
      const email = makeEmail({ subject: 'Your invoice' })
      expect(matches('subject:invoice', email)).toBe(true)
    })

    it('does not match text that is only in the body', () => {
      const email = makeEmail({ text: 'invoice attached' })
      expect(matches('subject:invoice', email)).toBe(false)
    })
  })

  describe('body:', () => {
    it('matches text in the plain text body', () => {
      const email = makeEmail({ text: 'Click unsubscribe' })
      expect(matches('body:unsubscribe', email)).toBe(true)
    })

    it('does not match text that is only in the subject', () => {
      const email = makeEmail({ subject: 'unsubscribe' })
      expect(matches('body:unsubscribe', email)).toBe(false)
    })

    it('does not match text that is only in the HTML body', () => {
      const email = makeEmail({ html: '<a>unsubscribe</a>' })
      expect(matches('body:unsubscribe', email)).toBe(false)
    })
  })

  describe('quoted phrases', () => {
    it('matches the whole phrase in order', () => {
      const email = makeEmail({ subject: 'Your password reset link' })
      expect(matches('"password reset"', email)).toBe(true)
    })

    it('does not match when the words are present but not as a phrase', () => {
      const email = makeEmail({ subject: 'Reset your password' })
      expect(matches('"password reset"', email)).toBe(false)
    })

    it('matches an unclosed phrase that runs to the end of the search', () => {
      const email = makeEmail({ subject: 'Your password reset link' })
      expect(matches('"password reset', email)).toBe(true)
    })

    it('matches a quoted operator-looking term only as literal text', () => {
      const email = makeEmail({ subject: 'Note: from:alice is literal' })
      expect(matches('"from:alice"', email)).toBe(true)
    })

    it('does not match a quoted operator-looking term against the From field', () => {
      const email = makeEmail({ from: [addr('alice@example.com')] })
      expect(matches('"from:alice"', email)).toBe(false)
    })
  })

  describe('is:', () => {
    it('matches a read email for is:read', () => {
      expect(matches('is:read', makeEmail({ read: true }))).toBe(true)
    })

    it('does not match an unread email for is:read', () => {
      expect(matches('is:read', makeEmail({ read: false }))).toBe(false)
    })

    it('matches an unread email for is:unread', () => {
      expect(matches('is:unread', makeEmail({ read: false }))).toBe(true)
    })

    it('does not match a read email for is:unread', () => {
      expect(matches('is:unread', makeEmail({ read: true }))).toBe(false)
    })
  })

  describe('has:attachment', () => {
    it('matches an email with at least one attachment', () => {
      const attachment = {
        filename: 'a.pdf',
        generatedFileName: 'hash.pdf',
        contentType: 'application/pdf',
        contentDisposition: 'attachment' as const,
      }
      expect(matches('has:attachment', makeEmail({ attachments: [attachment] }))).toBe(true)
    })

    it('does not match an email without attachments', () => {
      expect(matches('has:attachment', makeEmail({ attachments: [] }))).toBe(false)
    })
  })

  describe('larger: and smaller: are strict', () => {
    it('does not match an email exactly the size for larger:100kb', () => {
      expect(matches('larger:100kb', makeEmail({ size: 102400 }))).toBe(false)
    })

    it('matches an email one byte over the size for larger:100kb', () => {
      expect(matches('larger:100kb', makeEmail({ size: 102401 }))).toBe(true)
    })

    it('does not match an email exactly the size for smaller:1mb', () => {
      expect(matches('smaller:1mb', makeEmail({ size: 1048576 }))).toBe(false)
    })

    it('matches an email one byte under the size for smaller:1mb', () => {
      expect(matches('smaller:1mb', makeEmail({ size: 1048575 }))).toBe(true)
    })

    it('reads a size without a unit as bytes', () => {
      expect(matches('larger:10', makeEmail({ size: 11 }))).toBe(true)
    })
  })

  describe('before: and after: use UTC calendar days', () => {
    it('does not match an email received at the start of the day for before:', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 31, 0, 0, 0, 0)) })
      expect(matches('before:2026-01-31', email)).toBe(false)
    })

    it('matches an email received one millisecond before the start of the day for before:', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 30, 23, 59, 59, 999)) })
      expect(matches('before:2026-01-31', email)).toBe(true)
    })

    it('matches an email received at the start of the day for after:', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 31, 0, 0, 0, 0)) })
      expect(matches('after:2026-01-31', email)).toBe(true)
    })

    it('does not match an email received one millisecond before the start of the day for after:', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 30, 23, 59, 59, 999)) })
      expect(matches('after:2026-01-31', email)).toBe(false)
    })
  })

  describe('negation', () => {
    it('excludes an email that matches a negated field term', () => {
      const email = makeEmail({ from: [addr('alice@example.com')] })
      expect(matches('-from:alice', email)).toBe(false)
    })

    it('includes an email that does not match a negated field term', () => {
      const email = makeEmail({ from: [addr('bob@example.com')] })
      expect(matches('-from:alice', email)).toBe(true)
    })

    it('excludes a read email for -is:read', () => {
      expect(matches('-is:read', makeEmail({ read: true }))).toBe(false)
    })

    it('excludes an email that contains a negated quoted phrase', () => {
      const email = makeEmail({ subject: 'Your password reset' })
      expect(matches('-"password reset"', email)).toBe(false)
    })

    it('includes an email that does not contain a negated quoted phrase', () => {
      const email = makeEmail({ subject: 'Your password' })
      expect(matches('-"password reset"', email)).toBe(true)
    })
  })

  describe('combinations of rules', () => {
    it('requires both from: and is:unread', () => {
      const email = makeEmail({ from: [addr('alice@example.com')], read: true })
      expect(matches('from:alice is:unread', email)).toBe(false)
    })

    it('matches when from: and is:unread both hold', () => {
      const email = makeEmail({ from: [addr('alice@example.com')], read: false })
      expect(matches('from:alice is:unread', email)).toBe(true)
    })

    it('requires has:attachment and larger: to both hold', () => {
      const attachment = {
        filename: 'a.pdf',
        generatedFileName: 'hash.pdf',
        contentType: 'application/pdf',
        contentDisposition: 'attachment' as const,
      }
      const small = makeEmail({ attachments: [attachment], size: 100 })
      expect(matches('has:attachment larger:1kb', small)).toBe(false)
    })

    it('matches a date range made of after: and before:', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 15, 12)) })
      expect(matches('after:2026-01-15 before:2026-01-16', email)).toBe(true)
    })

    it('excludes an email on the upper bound day of a before: and after: range', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 16, 0, 0, 0, 0)) })
      expect(matches('after:2026-01-15 before:2026-01-16', email)).toBe(false)
    })

    it('combines a negated text term with a positive field term', () => {
      const email = makeEmail({ subject: 'Invoice', from: [addr('spam@example.com')] })
      expect(matches('invoice -from:spam', email)).toBe(false)
    })
  })
})
