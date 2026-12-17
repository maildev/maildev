import { describe, it, expect } from 'vitest'
import { matchesSearch, parseSearch } from '../utils/search.js'
import type { Attachment, Email } from '../types/index.js'

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date('2026-01-15T12:00:00.000Z'),
    read: false,
    subject: '',
    source: '/tmp/abc12345.eml',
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

const attachment: Attachment = {
  filename: 'a.txt',
  generatedFileName: 'hash',
  contentType: 'text/plain',
  contentDisposition: 'attachment',
}

function matches(email: Email, search: string): boolean {
  return matchesSearch(email, parseSearch(search))
}

describe('parseSearch', () => {
  it('returns no terms for an empty search', () => {
    expect(parseSearch('')).toEqual([])
  })

  it('returns no terms for a whitespace-only search', () => {
    expect(parseSearch('   \t  ')).toEqual([])
  })

  it('parses a bare word as plain text', () => {
    expect(parseSearch('welcome')).toEqual([{ negated: false, field: 'any', text: 'welcome' }])
  })

  it('splits terms on whitespace', () => {
    expect(parseSearch('one two')).toEqual([
      { negated: false, field: 'any', text: 'one' },
      { negated: false, field: 'any', text: 'two' },
    ])
  })

  it.each(['from', 'to', 'subject', 'body'] as const)('parses the %s operator', (field) => {
    expect(parseSearch(`${field}:alice`)).toEqual([{ negated: false, field, text: 'alice' }])
  })

  it('treats operator names as case-insensitive and keeps the value as typed', () => {
    expect(parseSearch('FROM:Alice')).toEqual([{ negated: false, field: 'from', text: 'Alice' }])
  })

  it('parses is:read and is:unread', () => {
    expect(parseSearch('is:read')).toEqual([{ negated: false, field: 'read', read: true }])
    expect(parseSearch('is:unread')).toEqual([{ negated: false, field: 'read', read: false }])
  })

  it('treats is: values as case-insensitive', () => {
    expect(parseSearch('IS:Read')).toEqual([{ negated: false, field: 'read', read: true }])
  })

  it('treats an invalid is: value as plain text', () => {
    expect(parseSearch('is:archived')).toEqual([
      { negated: false, field: 'any', text: 'is:archived' },
    ])
  })

  it('parses has:attachment case-insensitively', () => {
    expect(parseSearch('has:attachment')).toEqual([{ negated: false, field: 'attachment' }])
    expect(parseSearch('HAS:ATTACHMENT')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('treats an invalid has: value as plain text', () => {
    expect(parseSearch('has:image')).toEqual([{ negated: false, field: 'any', text: 'has:image' }])
  })

  it('parses sizes without a unit as bytes', () => {
    expect(parseSearch('larger:500')).toEqual([{ negated: false, field: 'larger', bytes: 500 }])
  })

  it('parses the b unit as bytes', () => {
    expect(parseSearch('smaller:500b')).toEqual([{ negated: false, field: 'smaller', bytes: 500 }])
  })

  it('parses 1 kb as 1024 bytes', () => {
    expect(parseSearch('larger:100kb')).toEqual([
      { negated: false, field: 'larger', bytes: 102400 },
    ])
  })

  it('parses 1 mb as 1024 kb', () => {
    expect(parseSearch('smaller:1mb')).toEqual([
      { negated: false, field: 'smaller', bytes: 1048576 },
    ])
  })

  it('treats size units as case-insensitive', () => {
    expect(parseSearch('larger:2KB')).toEqual([{ negated: false, field: 'larger', bytes: 2048 }])
    expect(parseSearch('larger:1MB')).toEqual([{ negated: false, field: 'larger', bytes: 1048576 }])
  })

  it('treats a non-numeric size as plain text', () => {
    expect(parseSearch('larger:huge')).toEqual([
      { negated: false, field: 'any', text: 'larger:huge' },
    ])
  })

  it('treats a fractional size as plain text because sizes are whole numbers', () => {
    expect(parseSearch('larger:1.5kb')).toEqual([
      { negated: false, field: 'any', text: 'larger:1.5kb' },
    ])
  })

  it('treats an unknown size unit as plain text', () => {
    expect(parseSearch('larger:5gb')).toEqual([
      { negated: false, field: 'any', text: 'larger:5gb' },
    ])
  })

  it('parses dates as the start of the UTC day', () => {
    expect(parseSearch('before:2026-01-31')).toEqual([
      { negated: false, field: 'before', time: Date.UTC(2026, 0, 31) },
    ])
    expect(parseSearch('after:2026-01-31')).toEqual([
      { negated: false, field: 'after', time: Date.UTC(2026, 0, 31) },
    ])
  })

  it('treats a calendar date that does not exist as plain text', () => {
    expect(parseSearch('before:2026-02-30')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-02-30' },
    ])
  })

  it('treats a date in the wrong format as plain text', () => {
    expect(parseSearch('after:31-01-2026')).toEqual([
      { negated: false, field: 'any', text: 'after:31-01-2026' },
    ])
  })

  it('treats a URL as plain text', () => {
    expect(parseSearch('https://example.com')).toEqual([
      { negated: false, field: 'any', text: 'https://example.com' },
    ])
  })

  it('treats an unknown operator as plain text', () => {
    expect(parseSearch('color:red')).toEqual([{ negated: false, field: 'any', text: 'color:red' }])
  })

  it('treats an operator with an empty value as plain text', () => {
    expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
  })

  it('keeps whitespace together inside double quotes', () => {
    expect(parseSearch('"password reset"')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('keeps whitespace together in a quoted operator value', () => {
    expect(parseSearch('subject:"password reset"')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('extends a missing closing quote to the end of the search', () => {
    expect(parseSearch('"password reset now')).toEqual([
      { negated: false, field: 'any', text: 'password reset now' },
    ])
  })

  it('extends a missing closing quote after an operator to the end of the search', () => {
    expect(parseSearch('subject:"password reset')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('treats a term that starts with a quote as plain text even if it looks like an operator', () => {
    expect(parseSearch('"from:alice"')).toEqual([
      { negated: false, field: 'any', text: 'from:alice' },
    ])
  })

  it('negates an operator term with a leading minus', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('negates a quoted phrase with a leading minus', () => {
    expect(parseSearch('-"password reset"')).toEqual([
      { negated: true, field: 'any', text: 'password reset' },
    ])
  })

  it('negates is:read with a leading minus', () => {
    expect(parseSearch('-is:read')).toEqual([{ negated: true, field: 'read', read: true }])
  })

  it('negates a plain word with a leading minus', () => {
    expect(parseSearch('-spam')).toEqual([{ negated: true, field: 'any', text: 'spam' }])
  })

  it('treats a lone minus as plain text', () => {
    expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
  })

  it('negates a term that falls back to plain text', () => {
    expect(parseSearch('-larger:huge')).toEqual([
      { negated: true, field: 'any', text: 'larger:huge' },
    ])
  })

  it('parses several operators in one search', () => {
    expect(parseSearch('from:alice is:unread larger:1kb')).toEqual([
      { negated: false, field: 'from', text: 'alice' },
      { negated: false, field: 'read', read: false },
      { negated: false, field: 'larger', bytes: 1024 },
    ])
  })
})

describe('matchesSearch', () => {
  it('matches every email when the term list is empty', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
  })

  it('matches every email for an empty search', () => {
    expect(matches(makeEmail({ subject: 'anything' }), '')).toBe(true)
  })

  describe('plain text', () => {
    it('matches the subject', () => {
      expect(matches(makeEmail({ subject: 'Welcome aboard' }), 'welcome')).toBe(true)
    })

    it('matches the From address', () => {
      expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), 'alice')).toBe(true)
    })

    it('matches the To display name', () => {
      expect(
        matches(makeEmail({ to: [{ address: 'x@example.com', name: 'Bobby' }] }), 'bobby')
      ).toBe(true)
    })

    it('matches the Cc field', () => {
      expect(matches(makeEmail({ cc: [{ address: 'carol@example.com' }] }), 'carol')).toBe(true)
    })

    it('matches the plain text body', () => {
      expect(matches(makeEmail({ text: 'Click to unsubscribe' }), 'unsubscribe')).toBe(true)
    })

    it('matches anywhere in the field, case-insensitively', () => {
      expect(matches(makeEmail({ subject: 'Your INVOICE is ready' }), 'voic')).toBe(true)
    })

    it('does not match when no field contains the text', () => {
      expect(matches(makeEmail({ subject: 'hello', text: 'world' }), 'invoice')).toBe(false)
    })

    it('matches a quoted phrase only when the whole phrase is present', () => {
      const email = makeEmail({ subject: 'password and reset' })
      expect(matches(email, '"password reset"')).toBe(false)
      expect(matches(makeEmail({ subject: 'password reset' }), '"password reset"')).toBe(true)
    })

    it('searches for the literal text of a quoted operator', () => {
      expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), '"from:alice"')).toBe(
        false
      )
      expect(matches(makeEmail({ subject: 'about from:alice' }), '"from:alice"')).toBe(true)
    })

    it('searches for the literal text of a URL', () => {
      expect(
        matches(makeEmail({ text: 'see https://example.com today' }), 'https://example.com')
      ).toBe(true)
    })

    it('searches for the literal text of an invalid size', () => {
      const email = makeEmail({ size: 5000, subject: 'larger:huge' })
      expect(matches(email, 'larger:huge')).toBe(true)
      expect(matches(makeEmail({ size: 5000 }), 'larger:huge')).toBe(false)
    })
  })

  describe('from:', () => {
    it('matches the address of a From entry', () => {
      expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), 'from:alice')).toBe(
        true
      )
    })

    it('matches the display name of a From entry', () => {
      expect(
        matches(
          makeEmail({ from: [{ address: 'x@example.com', name: 'Alice Smith' }] }),
          'from:smith'
        )
      ).toBe(true)
    })

    it('is case-insensitive', () => {
      expect(matches(makeEmail({ from: [{ address: 'Alice@Example.com' }] }), 'FROM:ALICE')).toBe(
        true
      )
    })

    it('does not match a To entry', () => {
      expect(matches(makeEmail({ to: [{ address: 'alice@example.com' }] }), 'from:alice')).toBe(
        false
      )
    })

    it('does not match the subject', () => {
      expect(matches(makeEmail({ subject: 'alice' }), 'from:alice')).toBe(false)
    })
  })

  describe('to:', () => {
    it('matches the address of a To entry', () => {
      expect(matches(makeEmail({ to: [{ address: 'bob@example.com' }] }), 'to:bob')).toBe(true)
    })

    it('matches the display name of a To entry', () => {
      expect(
        matches(makeEmail({ to: [{ address: 'x@example.com', name: 'Bob Jones' }] }), 'to:jones')
      ).toBe(true)
    })

    it('matches a Cc entry', () => {
      expect(matches(makeEmail({ cc: [{ address: 'bob@example.com' }] }), 'to:bob')).toBe(true)
    })

    it('does not match a From entry', () => {
      expect(matches(makeEmail({ from: [{ address: 'bob@example.com' }] }), 'to:bob')).toBe(false)
    })
  })

  describe('subject: and body:', () => {
    it('subject: matches the subject only', () => {
      expect(matches(makeEmail({ subject: 'Invoice 7' }), 'subject:invoice')).toBe(true)
      expect(matches(makeEmail({ text: 'invoice' }), 'subject:invoice')).toBe(false)
    })

    it('subject: matches a quoted phrase', () => {
      expect(
        matches(makeEmail({ subject: 'Your password reset' }), 'subject:"password reset"')
      ).toBe(true)
      expect(matches(makeEmail({ subject: 'password only' }), 'subject:"password reset"')).toBe(
        false
      )
    })

    it('body: matches the plain text body only', () => {
      expect(matches(makeEmail({ text: 'Please UNSUBSCRIBE' }), 'body:unsubscribe')).toBe(true)
      expect(matches(makeEmail({ subject: 'unsubscribe' }), 'body:unsubscribe')).toBe(false)
    })

    it('body: does not match an email without a body', () => {
      expect(matches(makeEmail(), 'body:anything')).toBe(false)
    })
  })

  describe('is:', () => {
    it('is:read matches only read emails', () => {
      expect(matches(makeEmail({ read: true }), 'is:read')).toBe(true)
      expect(matches(makeEmail({ read: false }), 'is:read')).toBe(false)
    })

    it('is:unread matches only unread emails', () => {
      expect(matches(makeEmail({ read: false }), 'is:unread')).toBe(true)
      expect(matches(makeEmail({ read: true }), 'is:unread')).toBe(false)
    })
  })

  describe('has:attachment', () => {
    it('matches an email with one attachment', () => {
      expect(matches(makeEmail({ attachments: [attachment] }), 'has:attachment')).toBe(true)
    })

    it('does not match an email without attachments', () => {
      expect(matches(makeEmail(), 'has:attachment')).toBe(false)
    })
  })

  describe('larger: and smaller:', () => {
    it('larger: excludes an email of exactly the size', () => {
      expect(matches(makeEmail({ size: 100 }), 'larger:100')).toBe(false)
    })

    it('larger: matches an email one byte above the size', () => {
      expect(matches(makeEmail({ size: 101 }), 'larger:100')).toBe(true)
    })

    it('smaller: excludes an email of exactly the size', () => {
      expect(matches(makeEmail({ size: 100 }), 'smaller:100')).toBe(false)
    })

    it('smaller: matches an email one byte below the size', () => {
      expect(matches(makeEmail({ size: 99 }), 'smaller:100')).toBe(true)
    })

    it('uses 1024 bytes for kb', () => {
      expect(matches(makeEmail({ size: 102400 }), 'larger:100kb')).toBe(false)
      expect(matches(makeEmail({ size: 102401 }), 'larger:100kb')).toBe(true)
    })

    it('uses 1024 kb for mb', () => {
      expect(matches(makeEmail({ size: 1048576 }), 'larger:1mb')).toBe(false)
      expect(matches(makeEmail({ size: 1048577 }), 'larger:1mb')).toBe(true)
      expect(matches(makeEmail({ size: 1048575 }), 'smaller:1mb')).toBe(true)
      expect(matches(makeEmail({ size: 1048576 }), 'smaller:1mb')).toBe(false)
    })

    it('matches a size range built from both operators', () => {
      const search = 'larger:100 smaller:200'
      expect(matches(makeEmail({ size: 150 }), search)).toBe(true)
      expect(matches(makeEmail({ size: 100 }), search)).toBe(false)
      expect(matches(makeEmail({ size: 200 }), search)).toBe(false)
    })
  })

  describe('before: and after:', () => {
    it('before: excludes an email received exactly at the start of the day', () => {
      expect(
        matches(makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') }), 'before:2026-01-31')
      ).toBe(false)
    })

    it('before: matches an email received one millisecond before the day starts', () => {
      expect(
        matches(makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') }), 'before:2026-01-31')
      ).toBe(true)
    })

    it('after: matches an email received exactly at the start of the day', () => {
      expect(
        matches(makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') }), 'after:2026-01-31')
      ).toBe(true)
    })

    it('after: excludes an email received one millisecond before the day starts', () => {
      expect(
        matches(makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') }), 'after:2026-01-31')
      ).toBe(false)
    })

    it('after: matches an email received late on that day', () => {
      expect(
        matches(makeEmail({ time: new Date('2026-01-31T23:59:59.999Z') }), 'after:2026-01-31')
      ).toBe(true)
    })

    it('matches a date range built from both operators', () => {
      const search = 'after:2026-01-10 before:2026-01-20'
      expect(matches(makeEmail({ time: new Date('2026-01-15T00:00:00.000Z') }), search)).toBe(true)
      expect(matches(makeEmail({ time: new Date('2026-01-20T00:00:00.000Z') }), search)).toBe(false)
      expect(matches(makeEmail({ time: new Date('2026-01-09T12:00:00.000Z') }), search)).toBe(false)
    })
  })

  describe('negation', () => {
    it('-from: excludes emails from the sender', () => {
      expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), '-from:alice')).toBe(
        false
      )
    })

    it('-from: keeps emails from other senders', () => {
      expect(matches(makeEmail({ from: [{ address: 'bob@example.com' }] }), '-from:alice')).toBe(
        true
      )
    })

    it('-is:read keeps only unread emails', () => {
      expect(matches(makeEmail({ read: false }), '-is:read')).toBe(true)
      expect(matches(makeEmail({ read: true }), '-is:read')).toBe(false)
    })

    it('negates a quoted phrase', () => {
      expect(matches(makeEmail({ subject: 'password reset' }), '-"password reset"')).toBe(false)
      expect(matches(makeEmail({ subject: 'password' }), '-"password reset"')).toBe(true)
    })

    it('negates has:attachment', () => {
      expect(matches(makeEmail({ attachments: [attachment] }), '-has:attachment')).toBe(false)
      expect(matches(makeEmail(), '-has:attachment')).toBe(true)
    })

    it('negates larger: so an email of exactly the size is kept', () => {
      expect(matches(makeEmail({ size: 100 }), '-larger:100')).toBe(true)
      expect(matches(makeEmail({ size: 101 }), '-larger:100')).toBe(false)
    })

    it('searches for a lone minus as literal text', () => {
      expect(matches(makeEmail({ subject: 'a - b' }), '-')).toBe(true)
      expect(matches(makeEmail({ subject: 'a b' }), '-')).toBe(false)
    })
  })

  describe('combining terms', () => {
    it('requires every term to match', () => {
      const email = makeEmail({ subject: 'Invoice', from: [{ address: 'alice@example.com' }] })
      expect(matches(email, 'subject:invoice from:alice')).toBe(true)
      expect(matches(email, 'subject:invoice from:bob')).toBe(false)
    })

    it('combines a positive and a negated term', () => {
      const search = 'from:alice -is:read'
      const from = [{ address: 'alice@example.com' }]
      expect(matches(makeEmail({ from, read: false }), search)).toBe(true)
      expect(matches(makeEmail({ from, read: true }), search)).toBe(false)
    })
  })
})
