import { describe, it, expect } from 'vitest'
import { matchesSearch, parseSearch } from '../utils/search.js'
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

const attachment: Attachment = {
  filename: 'report.pdf',
  generatedFileName: 'd41d8cd98f00b204e9800998ecf8427e',
  contentType: 'application/pdf',
  contentDisposition: 'attachment',
}

const matches = (search: string, email: Email): boolean => matchesSearch(email, parseSearch(search))

describe('parseSearch', () => {
  it('should return no terms for a blank search', () => {
    expect(parseSearch('')).toEqual([])
    expect(parseSearch('   \t ')).toEqual([])
  })

  it('should make one plain text term per whitespace separated word', () => {
    expect(parseSearch('welcome  invoice')).toEqual([
      { negated: false, field: 'any', text: 'welcome' },
      { negated: false, field: 'any', text: 'invoice' },
    ])
  })

  it('should keep double quoted whitespace in one plain text term', () => {
    expect(parseSearch('"password reset"')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('should extend an unclosed quote to the end of the search', () => {
    expect(parseSearch('"password reset')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('should keep quoted whitespace inside an operator value', () => {
    expect(parseSearch('subject:"password reset"')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('should extend an unclosed quote in an operator value to the end of the search', () => {
    expect(parseSearch('subject:"password reset')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('should treat a term that starts with a quote as plain text', () => {
    expect(parseSearch('"from:alice"')).toEqual([
      { negated: false, field: 'any', text: 'from:alice' },
    ])
  })

  it('should negate an operator term with a leading minus', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('should negate a quoted plain text phrase with a leading minus', () => {
    expect(parseSearch('-"password reset"')).toEqual([
      { negated: true, field: 'any', text: 'password reset' },
    ])
  })

  it('should negate an is: term with a leading minus', () => {
    expect(parseSearch('-is:read')).toEqual([{ negated: true, field: 'read', read: true }])
  })

  it('should treat a lone minus as plain text', () => {
    expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
  })

  it('should parse operator names case-insensitively', () => {
    expect(parseSearch('FROM:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('should parse is: and has: values case-insensitively', () => {
    expect(parseSearch('IS:Unread HAS:Attachment')).toEqual([
      { negated: false, field: 'read', read: false },
      { negated: false, field: 'attachment' },
    ])
  })

  it('should map is:unread to read false', () => {
    expect(parseSearch('is:unread')).toEqual([{ negated: false, field: 'read', read: false }])
  })

  it('should read a size without a unit as bytes', () => {
    expect(parseSearch('larger:100')).toEqual([{ negated: false, field: 'larger', bytes: 100 }])
  })

  it('should read 1 kb as 1024 bytes', () => {
    expect(parseSearch('larger:1kb')).toEqual([{ negated: false, field: 'larger', bytes: 1024 }])
  })

  it('should read 1 mb as 1024 kb', () => {
    expect(parseSearch('smaller:1mb')).toEqual([
      { negated: false, field: 'smaller', bytes: 1048576 },
    ])
  })

  it('should parse size units case-insensitively', () => {
    expect(parseSearch('larger:100KB')).toEqual([
      { negated: false, field: 'larger', bytes: 102400 },
    ])
  })

  it('should treat a size that is not a whole number as plain text', () => {
    expect(parseSearch('larger:1.5kb')).toEqual([
      { negated: false, field: 'any', text: 'larger:1.5kb' },
    ])
  })

  it('should treat a non-numeric size as plain text', () => {
    expect(parseSearch('larger:huge')).toEqual([
      { negated: false, field: 'any', text: 'larger:huge' },
    ])
  })

  it('should treat a size with an unknown unit as plain text', () => {
    expect(parseSearch('smaller:5gb')).toEqual([
      { negated: false, field: 'any', text: 'smaller:5gb' },
    ])
  })

  it('should treat a negative size as plain text', () => {
    expect(parseSearch('larger:-5')).toEqual([{ negated: false, field: 'any', text: 'larger:-5' }])
  })

  it('should read a day as the start of that day in UTC', () => {
    expect(parseSearch('before:2026-01-31')).toEqual([
      { negated: false, field: 'before', time: Date.UTC(2026, 0, 31) },
    ])
  })

  it('should treat an impossible calendar day as plain text', () => {
    expect(parseSearch('before:2026-02-30')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-02-30' },
    ])
    expect(parseSearch('after:2026-13-01')).toEqual([
      { negated: false, field: 'any', text: 'after:2026-13-01' },
    ])
  })

  it('should treat a date that is not written as YYYY-MM-DD as plain text', () => {
    expect(parseSearch('before:2026-1-31')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-1-31' },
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

  it('should treat an operator without a value as plain text', () => {
    expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
  })

  it('should treat an is: value other than read or unread as plain text', () => {
    expect(parseSearch('is:seen')).toEqual([{ negated: false, field: 'any', text: 'is:seen' }])
  })

  it('should treat a has: value other than attachment as plain text', () => {
    expect(parseSearch('has:file')).toEqual([{ negated: false, field: 'any', text: 'has:file' }])
  })
})

describe('matchesSearch', () => {
  it('should match every email when the term list is empty', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
  })

  it('should match every email when the search is blank', () => {
    expect(matches('   ', makeEmail({ subject: 'Hello' }))).toBe(true)
  })

  it('should match plain text in the subject case-insensitively', () => {
    expect(matches('invoice', makeEmail({ subject: 'Your INVOICE is ready' }))).toBe(true)
  })

  it('should match plain text in the plain text body', () => {
    expect(matches('unsubscribe', makeEmail({ text: 'Click to unsubscribe' }))).toBe(true)
  })

  it('should not match plain text that only appears in the html body', () => {
    expect(matches('unsubscribe', makeEmail({ html: '<a>unsubscribe</a>' }))).toBe(false)
  })

  it('should not match plain text that only appears in the headers', () => {
    expect(matches('welcome', makeEmail({ headers: { 'X-Tag': 'welcome' } }))).toBe(false)
  })

  it('should match plain text in a Cc address', () => {
    const email = makeEmail({ cc: [{ address: 'welcome@example.com' }] })
    expect(matches('welcome', email)).toBe(true)
  })

  it('should match from: against the address of a From entry', () => {
    const email = makeEmail({ from: [{ address: 'alice@example.com' }] })
    expect(matches('from:alice', email)).toBe(true)
  })

  it('should match from: against the display name of a From entry', () => {
    const email = makeEmail({ from: [{ address: 'bob@example.com', name: 'Alice Smith' }] })
    expect(matches('from:alice', email)).toBe(true)
  })

  it('should not match from: against a To entry', () => {
    const email = makeEmail({
      from: [{ address: 'bob@example.com' }],
      to: [{ address: 'alice@example.com' }],
    })
    expect(matches('from:alice', email)).toBe(false)
  })

  it('should match to: against a To entry', () => {
    const email = makeEmail({ to: [{ address: 'bob@example.com' }] })
    expect(matches('to:bob', email)).toBe(true)
  })

  it('should match to: against a Cc entry', () => {
    const email = makeEmail({ cc: [{ address: 'bob@example.com' }] })
    expect(matches('to:bob', email)).toBe(true)
  })

  it('should not match to: against a From entry', () => {
    const email = makeEmail({
      from: [{ address: 'bob@example.com' }],
      to: [{ address: 'carol@example.com' }],
    })
    expect(matches('to:bob', email)).toBe(false)
  })

  it('should only search the subject for subject:', () => {
    expect(matches('subject:invoice', makeEmail({ subject: 'Hello', text: 'invoice' }))).toBe(false)
  })

  it('should only search the plain text body for body:', () => {
    expect(matches('body:unsubscribe', makeEmail({ subject: 'unsubscribe', text: 'hi' }))).toBe(
      false
    )
  })

  it('should match a quoted phrase with the same words in the same order', () => {
    expect(matches('"password reset"', makeEmail({ subject: 'Password reset link' }))).toBe(true)
  })

  it('should not match a quoted phrase when the words are in another order', () => {
    expect(matches('"password reset"', makeEmail({ subject: 'Reset your password' }))).toBe(false)
  })

  it('should match a quoted operator value as a phrase', () => {
    expect(matches('subject:"password reset"', makeEmail({ subject: 'Password Reset' }))).toBe(true)
  })

  it('should match is:read against read emails only', () => {
    expect(matches('is:read', makeEmail({ read: true }))).toBe(true)
    expect(matches('is:read', makeEmail({ read: false }))).toBe(false)
  })

  it('should match is:unread against unread emails only', () => {
    expect(matches('is:unread', makeEmail({ read: false }))).toBe(true)
    expect(matches('is:unread', makeEmail({ read: true }))).toBe(false)
  })

  it('should match has:attachment against emails with at least one attachment', () => {
    expect(matches('has:attachment', makeEmail({ attachments: [attachment] }))).toBe(true)
    expect(matches('has:attachment', makeEmail({ attachments: [] }))).toBe(false)
  })

  it('should match larger only when the email is strictly larger than the size', () => {
    expect(matches('larger:100kb', makeEmail({ size: 102400 }))).toBe(false)
    expect(matches('larger:100kb', makeEmail({ size: 102401 }))).toBe(true)
  })

  it('should match smaller only when the email is strictly smaller than the size', () => {
    expect(matches('smaller:1mb', makeEmail({ size: 1048576 }))).toBe(false)
    expect(matches('smaller:1mb', makeEmail({ size: 1048575 }))).toBe(true)
  })

  it('should compare against 1 mb as 1024 kb', () => {
    expect(matches('larger:1mb', makeEmail({ size: 1048576 }))).toBe(false)
    expect(matches('larger:1mb', makeEmail({ size: 1048577 }))).toBe(true)
  })

  it('should match before only before the start of that day', () => {
    expect(
      matches('before:2026-01-31', makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') }))
    ).toBe(false)
    expect(
      matches('before:2026-01-31', makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') }))
    ).toBe(true)
  })

  it('should match after from the start of that day onwards', () => {
    expect(
      matches('after:2026-01-31', makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') }))
    ).toBe(true)
    expect(
      matches('after:2026-01-31', makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') }))
    ).toBe(false)
  })

  it('should compare dates by the UTC calendar day', () => {
    // 2026-01-30 23:30 at UTC-02:00 is 2026-01-31 01:30 UTC
    const email = makeEmail({ time: new Date('2026-01-30T23:30:00.000-02:00') })
    expect(matches('after:2026-01-31', email)).toBe(true)
    expect(matches('before:2026-01-31', email)).toBe(false)
  })

  it('should exclude emails matching a negated operator term', () => {
    const alice = makeEmail({ from: [{ address: 'alice@example.com' }] })
    const bob = makeEmail({ from: [{ address: 'bob@example.com' }] })
    expect(matches('-from:alice', alice)).toBe(false)
    expect(matches('-from:alice', bob)).toBe(true)
  })

  it('should exclude read emails for a negated is:read', () => {
    expect(matches('-is:read', makeEmail({ read: true }))).toBe(false)
    expect(matches('-is:read', makeEmail({ read: false }))).toBe(true)
  })

  it('should exclude emails containing a negated quoted phrase', () => {
    expect(matches('-"password reset"', makeEmail({ subject: 'Password Reset' }))).toBe(false)
    expect(matches('-"password reset"', makeEmail({ subject: 'Reset your password' }))).toBe(true)
  })

  it('should match a lone minus against text containing a minus sign', () => {
    expect(matches('-', makeEmail({ subject: 'Re-invoice' }))).toBe(true)
    expect(matches('-', makeEmail({ subject: 'Invoice' }))).toBe(false)
  })

  it('should require every term to match', () => {
    const search = 'is:unread from:alice'
    const unreadFromAlice = makeEmail({ read: false, from: [{ address: 'alice@example.com' }] })
    const readFromAlice = makeEmail({ read: true, from: [{ address: 'alice@example.com' }] })
    expect(matches(search, unreadFromAlice)).toBe(true)
    expect(matches(search, readFromAlice)).toBe(false)
  })

  it('should combine a negated term with a positive term', () => {
    const search = '-from:alice to:bob'
    expect(
      matches(
        search,
        makeEmail({ from: [{ address: 'bob@example.com' }], to: [{ address: 'bob@example.com' }] })
      )
    ).toBe(true)
    expect(
      matches(
        search,
        makeEmail({
          from: [{ address: 'alice@example.com' }],
          to: [{ address: 'bob@example.com' }],
        })
      )
    ).toBe(false)
    expect(
      matches(
        search,
        makeEmail({
          from: [{ address: 'bob@example.com' }],
          to: [{ address: 'carol@example.com' }],
        })
      )
    ).toBe(false)
  })

  it('should combine a larger and a smaller bound', () => {
    const search = 'larger:1kb smaller:1mb'
    expect(matches(search, makeEmail({ size: 1024 }))).toBe(false)
    expect(matches(search, makeEmail({ size: 1025 }))).toBe(true)
    expect(matches(search, makeEmail({ size: 1048575 }))).toBe(true)
    expect(matches(search, makeEmail({ size: 1048576 }))).toBe(false)
  })

  it('should combine an after and a before bound into one day', () => {
    const search = 'after:2026-01-31 before:2026-02-01'
    expect(matches(search, makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') }))).toBe(false)
    expect(matches(search, makeEmail({ time: new Date('2026-01-31T12:00:00.000Z') }))).toBe(true)
    expect(matches(search, makeEmail({ time: new Date('2026-02-01T00:00:00.000Z') }))).toBe(false)
  })

  it('should match an unknown operator as the literal text typed', () => {
    expect(matches('foo:bar', makeEmail({ subject: 'foo:bar' }))).toBe(true)
    expect(matches('foo:bar', makeEmail({ subject: 'foo' }))).toBe(false)
  })

  it('should match a URL as the literal text typed', () => {
    expect(matches('https://example.com', makeEmail({ subject: 'see https://example.com' }))).toBe(
      true
    )
    expect(matches('https://example.com', makeEmail({ subject: 'example' }))).toBe(false)
  })

  it('should match larger with a non-numeric value as the literal text typed', () => {
    expect(matches('larger:huge', makeEmail({ subject: 'larger:huge' }))).toBe(true)
    expect(matches('larger:huge', makeEmail({ size: 999999, subject: 'Hi' }))).toBe(false)
  })

  it('should match an operator without a value as the literal text typed', () => {
    expect(matches('from:', makeEmail({ subject: 'from:' }))).toBe(true)
    expect(matches('from:', makeEmail({ from: [{ address: 'alice@example.com' }] }))).toBe(false)
  })

  it('should match an impossible date as the literal text typed', () => {
    expect(matches('before:2026-02-30', makeEmail({ subject: 'before:2026-02-30' }))).toBe(true)
    expect(
      matches('before:2026-02-30', makeEmail({ time: new Date('2026-01-01T00:00:00.000Z') }))
    ).toBe(false)
  })
})
