import { describe, it, expect } from 'vitest'
import { parseSearch, matchesSearch } from '../utils/search.js'
import type { Attachment, Email } from '../types/index.js'

const DAY = Date.UTC(2026, 0, 31)

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date(DAY + 12 * 3600 * 1000),
    read: false,
    subject: 'Hello',
    source: '/tmp/abc12345.eml',
    size: 1000,
    sizeHuman: '1 KB',
    from: [{ address: 'sender@example.com' }],
    to: [{ address: 'receiver@example.com' }],
    headers: {},
    attachments: [],
    envelope: {
      from: { address: 'sender@example.com' },
      to: [{ address: 'receiver@example.com' }],
    },
    ...overrides,
  }
}

const attachment: Attachment = {
  filename: 'a.txt',
  generatedFileName: 'abcdef',
  contentType: 'text/plain',
  contentDisposition: 'attachment',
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
    expect(parseSearch('welcome   back')).toEqual([
      { negated: false, field: 'any', text: 'welcome' },
      { negated: false, field: 'any', text: 'back' },
    ])
  })

  it.each(['from', 'to', 'subject', 'body'] as const)('should parse the %s operator', (name) => {
    expect(parseSearch(`${name}:alice`)).toEqual([{ negated: false, field: name, text: 'alice' }])
  })

  it('should treat operator names as case-insensitive', () => {
    expect(parseSearch('FROM:Alice')).toEqual([{ negated: false, field: 'from', text: 'Alice' }])
  })

  it('should parse is:read and is:unread', () => {
    expect(parseSearch('is:read is:unread')).toEqual([
      { negated: false, field: 'read', read: true },
      { negated: false, field: 'read', read: false },
    ])
  })

  it('should treat is: values as case-insensitive', () => {
    expect(parseSearch('is:READ')).toEqual([{ negated: false, field: 'read', read: true }])
  })

  it('should parse has:attachment case-insensitively', () => {
    expect(parseSearch('has:Attachment')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('should treat an unknown is: value as plain text', () => {
    expect(parseSearch('is:starred')).toEqual([
      { negated: false, field: 'any', text: 'is:starred' },
    ])
  })

  it('should treat an unknown has: value as plain text', () => {
    expect(parseSearch('has:image')).toEqual([{ negated: false, field: 'any', text: 'has:image' }])
  })

  it('should read a size without a unit as bytes', () => {
    expect(parseSearch('larger:500')).toEqual([{ negated: false, field: 'larger', bytes: 500 }])
  })

  it('should read the b unit as bytes', () => {
    expect(parseSearch('smaller:500b')).toEqual([{ negated: false, field: 'smaller', bytes: 500 }])
  })

  it('should read 1 kb as 1024 bytes', () => {
    expect(parseSearch('larger:100kb')).toEqual([
      { negated: false, field: 'larger', bytes: 102400 },
    ])
  })

  it('should read 1 mb as 1024 kb', () => {
    expect(parseSearch('smaller:1mb')).toEqual([
      { negated: false, field: 'smaller', bytes: 1024 * 1024 },
    ])
  })

  it('should treat size units as case-insensitive', () => {
    expect(parseSearch('larger:2KB')).toEqual([{ negated: false, field: 'larger', bytes: 2048 }])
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

  it('should parse before: as the start of that UTC day', () => {
    expect(parseSearch('before:2026-01-31')).toEqual([
      { negated: false, field: 'before', time: DAY },
    ])
  })

  it('should parse after: as the start of that UTC day', () => {
    expect(parseSearch('after:2026-01-31')).toEqual([{ negated: false, field: 'after', time: DAY }])
  })

  it('should treat an impossible calendar date as plain text', () => {
    expect(parseSearch('before:2026-02-30')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-02-30' },
    ])
  })

  it('should treat a date not written as YYYY-MM-DD as plain text', () => {
    expect(parseSearch('after:2026-1-5')).toEqual([
      { negated: false, field: 'any', text: 'after:2026-1-5' },
    ])
  })

  it('should treat an unknown operator as plain text', () => {
    expect(parseSearch('foo:bar')).toEqual([{ negated: false, field: 'any', text: 'foo:bar' }])
  })

  it('should treat a URL as plain text', () => {
    expect(parseSearch('https://example.com')).toEqual([
      { negated: false, field: 'any', text: 'https://example.com' },
    ])
  })

  it('should treat an operator with an empty value as plain text', () => {
    expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
  })

  it('should keep whitespace together inside double quotes', () => {
    expect(parseSearch('"password reset"')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('should keep whitespace together in a quoted operator value', () => {
    expect(parseSearch('subject:"password reset"')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('should extend a missing closing quote to the end of the search', () => {
    expect(parseSearch('"password reset now')).toEqual([
      { negated: false, field: 'any', text: 'password reset now' },
    ])
  })

  it('should extend a missing closing quote after an operator to the end of the search', () => {
    expect(parseSearch('subject:"password reset')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('should treat a quoted term that looks like an operator as literal text', () => {
    expect(parseSearch('"from:alice"')).toEqual([
      { negated: false, field: 'any', text: 'from:alice' },
    ])
  })

  it('should negate an operator term with a leading minus', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('should negate a quoted term with a leading minus', () => {
    expect(parseSearch('-"password reset"')).toEqual([
      { negated: true, field: 'any', text: 'password reset' },
    ])
  })

  it('should negate a plain word with a leading minus', () => {
    expect(parseSearch('-spam')).toEqual([{ negated: true, field: 'any', text: 'spam' }])
  })

  it('should negate is:read', () => {
    expect(parseSearch('-is:read')).toEqual([{ negated: true, field: 'read', read: true }])
  })

  it('should negate a quoted operator value', () => {
    expect(parseSearch('-subject:"password reset"')).toEqual([
      { negated: true, field: 'subject', text: 'password reset' },
    ])
  })

  it('should treat a lone minus as plain text', () => {
    expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
  })

  it('should not carry a negation over to the next term', () => {
    expect(parseSearch('-from:alice bob')).toEqual([
      { negated: true, field: 'from', text: 'alice' },
      { negated: false, field: 'any', text: 'bob' },
    ])
  })
})

describe('matchesSearch', () => {
  it('should match every email when the search is empty', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
    expect(matches(makeEmail(), '')).toBe(true)
  })

  it('should require every term to match', () => {
    const email = makeEmail({ subject: 'Invoice 42' })
    expect(matches(email, 'invoice 42')).toBe(true)
    expect(matches(email, 'invoice missing')).toBe(false)
  })

  it('should match plain text anywhere in the subject, case-insensitively', () => {
    expect(matches(makeEmail({ subject: 'Welcome Aboard' }), 'COME abo')).toBe(true)
  })

  it('should match plain text in From, To and Cc', () => {
    const email = makeEmail({
      from: [{ address: 'frank@example.com' }],
      to: [{ address: 'tina@example.com' }],
      cc: [{ address: 'carl@example.com' }],
    })
    expect(matches(email, 'frank')).toBe(true)
    expect(matches(email, 'tina')).toBe(true)
    expect(matches(email, 'carl')).toBe(true)
  })

  it('should match plain text in the plain text body', () => {
    expect(matches(makeEmail({ text: 'Click to unsubscribe' }), 'unsubscribe')).toBe(true)
  })

  it('should not match plain text that is only in the html body', () => {
    expect(matches(makeEmail({ html: '<p>onlyinhtml</p>' }), 'onlyinhtml')).toBe(false)
  })

  it('should match from: against the address of a From entry', () => {
    const email = makeEmail({ from: [{ address: 'alice@example.com' }] })
    expect(matches(email, 'from:ALICE')).toBe(true)
  })

  it('should match from: against the display name of a From entry', () => {
    const email = makeEmail({ from: [{ address: 'a@example.com', name: 'Alice Smith' }] })
    expect(matches(email, 'from:smith')).toBe(true)
  })

  it('should not match from: against To entries', () => {
    const email = makeEmail({ to: [{ address: 'alice@example.com' }] })
    expect(matches(email, 'from:alice')).toBe(false)
  })

  it('should match to: against the address of a To entry', () => {
    const email = makeEmail({ to: [{ address: 'bob@example.com' }] })
    expect(matches(email, 'to:bob')).toBe(true)
  })

  it('should match to: against the display name of a To entry', () => {
    const email = makeEmail({ to: [{ address: 'b@example.com', name: 'Bob Jones' }] })
    expect(matches(email, 'to:jones')).toBe(true)
  })

  it('should match to: against Cc entries', () => {
    const email = makeEmail({ cc: [{ address: 'bob@example.com' }] })
    expect(matches(email, 'to:bob')).toBe(true)
  })

  it('should not match to: against From entries', () => {
    const email = makeEmail({ from: [{ address: 'bob@example.com' }] })
    expect(matches(email, 'to:bob')).toBe(false)
  })

  it('should match subject: only against the subject', () => {
    const email = makeEmail({ subject: 'Invoice', text: 'receipt' })
    expect(matches(email, 'subject:invoice')).toBe(true)
    expect(matches(email, 'subject:receipt')).toBe(false)
  })

  it('should match a quoted subject: value containing whitespace', () => {
    const email = makeEmail({ subject: 'Your password reset link' })
    expect(matches(email, 'subject:"password reset"')).toBe(true)
    expect(matches(email, 'subject:"reset password"')).toBe(false)
  })

  it('should match body: only against the plain text body', () => {
    const email = makeEmail({ subject: 'unsubscribe', text: 'Hi there' })
    expect(matches(email, 'body:unsubscribe')).toBe(false)
    expect(matches(makeEmail({ text: 'Please UNSUBSCRIBE' }), 'body:unsubscribe')).toBe(true)
  })

  it('should not match body: when the email has no plain text body', () => {
    expect(matches(makeEmail(), 'body:anything')).toBe(false)
  })

  it('should match is:read only against read emails', () => {
    expect(matches(makeEmail({ read: true }), 'is:read')).toBe(true)
    expect(matches(makeEmail({ read: false }), 'is:read')).toBe(false)
  })

  it('should match is:unread only against unread emails', () => {
    expect(matches(makeEmail({ read: false }), 'is:unread')).toBe(true)
    expect(matches(makeEmail({ read: true }), 'is:unread')).toBe(false)
  })

  it('should match has:attachment only when there is at least one attachment', () => {
    expect(matches(makeEmail({ attachments: [attachment] }), 'has:attachment')).toBe(true)
    expect(matches(makeEmail({ attachments: [] }), 'has:attachment')).toBe(false)
  })

  it('should not match larger: when the size equals the limit', () => {
    expect(matches(makeEmail({ size: 100 }), 'larger:100')).toBe(false)
  })

  it('should match larger: when the size is one byte above the limit', () => {
    expect(matches(makeEmail({ size: 101 }), 'larger:100')).toBe(true)
  })

  it('should not match smaller: when the size equals the limit', () => {
    expect(matches(makeEmail({ size: 100 }), 'smaller:100')).toBe(false)
  })

  it('should match smaller: when the size is one byte below the limit', () => {
    expect(matches(makeEmail({ size: 99 }), 'smaller:100')).toBe(true)
  })

  it('should use 1024 bytes for larger:1kb', () => {
    expect(matches(makeEmail({ size: 1024 }), 'larger:1kb')).toBe(false)
    expect(matches(makeEmail({ size: 1025 }), 'larger:1kb')).toBe(true)
  })

  it('should use 1024 kb for larger:1mb', () => {
    expect(matches(makeEmail({ size: 1024 * 1024 }), 'larger:1mb')).toBe(false)
    expect(matches(makeEmail({ size: 1024 * 1024 + 1 }), 'larger:1mb')).toBe(true)
  })

  it('should use 1024 kb for smaller:1mb', () => {
    expect(matches(makeEmail({ size: 1024 * 1024 - 1 }), 'smaller:1mb')).toBe(true)
    expect(matches(makeEmail({ size: 1024 * 1024 }), 'smaller:1mb')).toBe(false)
  })

  it('should match before: for an email received one millisecond before the day starts', () => {
    expect(matches(makeEmail({ time: new Date(DAY - 1) }), 'before:2026-01-31')).toBe(true)
  })

  it('should not match before: for an email received exactly at the start of the day', () => {
    expect(matches(makeEmail({ time: new Date(DAY) }), 'before:2026-01-31')).toBe(false)
  })

  it('should match after: for an email received exactly at the start of the day', () => {
    expect(matches(makeEmail({ time: new Date(DAY) }), 'after:2026-01-31')).toBe(true)
  })

  it('should not match after: for an email received one millisecond before the day starts', () => {
    expect(matches(makeEmail({ time: new Date(DAY - 1) }), 'after:2026-01-31')).toBe(false)
  })

  it('should exclude emails that match a negated term', () => {
    const email = makeEmail({ from: [{ address: 'alice@example.com' }] })
    expect(matches(email, '-from:alice')).toBe(false)
    expect(matches(email, '-from:bob')).toBe(true)
  })

  it('should negate a quoted plain text term', () => {
    const email = makeEmail({ subject: 'Password reset' })
    expect(matches(email, '-"password reset"')).toBe(false)
    expect(matches(makeEmail({ subject: 'Hello' }), '-"password reset"')).toBe(true)
  })

  it('should negate is:read', () => {
    expect(matches(makeEmail({ read: true }), '-is:read')).toBe(false)
    expect(matches(makeEmail({ read: false }), '-is:read')).toBe(true)
  })

  it('should combine a negated term with a positive term', () => {
    const email = makeEmail({ subject: 'Invoice', from: [{ address: 'alice@example.com' }] })
    expect(matches(email, 'subject:invoice -from:alice')).toBe(false)
    expect(matches(email, 'subject:invoice -from:bob')).toBe(true)
  })

  it('should look for the literal text of an invalid size', () => {
    expect(matches(makeEmail({ subject: 'larger:huge' }), 'larger:huge')).toBe(true)
    expect(matches(makeEmail({ subject: 'Hello' }), 'larger:huge')).toBe(false)
  })

  it('should look for the literal text of an impossible date', () => {
    expect(matches(makeEmail({ subject: 'before:2026-02-30' }), 'before:2026-02-30')).toBe(true)
    expect(matches(makeEmail({ subject: 'Hello' }), 'before:2026-02-30')).toBe(false)
  })

  it('should look for the literal text of a quoted operator term', () => {
    expect(matches(makeEmail({ subject: 'about from:alice' }), '"from:alice"')).toBe(true)
    expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), '"from:alice"')).toBe(
      false
    )
  })

  it('should look for a lone minus as literal text', () => {
    expect(matches(makeEmail({ subject: 'a - b' }), '-')).toBe(true)
    expect(matches(makeEmail({ subject: 'ab' }), '-')).toBe(false)
  })
})
