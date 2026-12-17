import { describe, it, expect } from 'vitest'
import { matchesSearch, parseSearch } from '../utils/search.js'
import type { Address, Attachment, Email } from '../types/index.js'

const ALICE: Address = { address: 'alice@example.com', name: 'Alice Smith' }
const BOB: Address = { address: 'bob@example.com', name: 'Bob Jones' }
const CAROL: Address = { address: 'carol@example.com', name: 'Carol White' }
const ATTACHMENT: Attachment = {
  filename: 'report.pdf',
  generatedFileName: 'd41d8cd98f00b204e9800998ecf8427e',
  contentType: 'application/pdf',
  contentDisposition: 'attachment',
}

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abcd1234',
    time: new Date('2026-01-15T12:00:00.000Z'),
    read: false,
    subject: '',
    source: 'abcd1234.eml',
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

function matches(email: Email, search: string): boolean {
  return matchesSearch(email, parseSearch(search))
}

describe('parseSearch', () => {
  it('returns no terms for a blank search', () => {
    expect(parseSearch('')).toEqual([])
    expect(parseSearch('   ')).toEqual([])
  })

  it('reads a bare word as a plain text term', () => {
    expect(parseSearch('welcome')).toEqual([{ negated: false, field: 'any', text: 'welcome' }])
  })

  it('splits terms on whitespace', () => {
    expect(parseSearch('  alpha \t beta ')).toEqual([
      { negated: false, field: 'any', text: 'alpha' },
      { negated: false, field: 'any', text: 'beta' },
    ])
  })

  it('keeps a quoted phrase together as one plain text term', () => {
    expect(parseSearch('"password reset"')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('extends an unclosed quote to the end of the search', () => {
    expect(parseSearch('"password reset')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('extends an unclosed quote after an operator to the end of the search', () => {
    expect(parseSearch('subject:"password reset')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('reads a term that starts with a quote as literal text', () => {
    expect(parseSearch('"from:alice"')).toEqual([
      { negated: false, field: 'any', text: 'from:alice' },
    ])
  })

  it('reads a quoted operator value as one phrase', () => {
    expect(parseSearch('subject:"password reset"')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('reads the operator name case-insensitively', () => {
    expect(parseSearch('FROM:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('maps from, to, subject and body to their text fields', () => {
    expect(parseSearch('from:a to:b subject:c body:d')).toEqual([
      { negated: false, field: 'from', text: 'a' },
      { negated: false, field: 'to', text: 'b' },
      { negated: false, field: 'subject', text: 'c' },
      { negated: false, field: 'body', text: 'd' },
    ])
  })

  it('maps is:read and is:unread to the read flag', () => {
    expect(parseSearch('is:read is:unread')).toEqual([
      { negated: false, field: 'read', read: true },
      { negated: false, field: 'read', read: false },
    ])
  })

  it('reads the is: value case-insensitively', () => {
    expect(parseSearch('IS:Read')).toEqual([{ negated: false, field: 'read', read: true }])
  })

  it('treats an is: value other than read or unread as plain text', () => {
    expect(parseSearch('is:seen')).toEqual([{ negated: false, field: 'any', text: 'is:seen' }])
  })

  it('maps has:attachment to the attachment field', () => {
    expect(parseSearch('has:attachment')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('treats a has: value other than attachment as plain text', () => {
    expect(parseSearch('has:image')).toEqual([{ negated: false, field: 'any', text: 'has:image' }])
  })

  it('reads a size without a unit as bytes', () => {
    expect(parseSearch('larger:100')).toEqual([{ negated: false, field: 'larger', bytes: 100 }])
  })

  it('reads kb as 1024 bytes', () => {
    expect(parseSearch('larger:2kb')).toEqual([{ negated: false, field: 'larger', bytes: 2048 }])
  })

  it('reads mb as 1024 kb', () => {
    expect(parseSearch('smaller:1mb')).toEqual([
      { negated: false, field: 'smaller', bytes: 1048576 },
    ])
  })

  it('reads size units case-insensitively', () => {
    expect(parseSearch('larger:1KB')).toEqual([{ negated: false, field: 'larger', bytes: 1024 }])
  })

  it('treats a size that is not a whole number as plain text', () => {
    expect(parseSearch('larger:1.5kb')).toEqual([
      { negated: false, field: 'any', text: 'larger:1.5kb' },
    ])
  })

  it('treats a size with an unknown unit as plain text', () => {
    expect(parseSearch('larger:10gb')).toEqual([
      { negated: false, field: 'any', text: 'larger:10gb' },
    ])
  })

  it('treats a size that is not a number as plain text', () => {
    expect(parseSearch('larger:huge')).toEqual([
      { negated: false, field: 'any', text: 'larger:huge' },
    ])
  })

  it('reads a date as the start of that day in UTC', () => {
    expect(parseSearch('after:2026-01-31')).toEqual([
      { negated: false, field: 'after', time: Date.UTC(2026, 0, 31) },
    ])
  })

  it('treats an impossible calendar date as plain text', () => {
    expect(parseSearch('before:2026-02-30')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-02-30' },
    ])
  })

  it('treats a date that is not written YYYY-MM-DD as plain text', () => {
    expect(parseSearch('after:2026-1-5')).toEqual([
      { negated: false, field: 'any', text: 'after:2026-1-5' },
    ])
  })

  it('treats an operator with an empty value as plain text', () => {
    expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
  })

  it('treats an unknown operator as plain text', () => {
    expect(parseSearch('cc:alice')).toEqual([{ negated: false, field: 'any', text: 'cc:alice' }])
  })

  it('treats a URL as plain text', () => {
    expect(parseSearch('https://example.com')).toEqual([
      { negated: false, field: 'any', text: 'https://example.com' },
    ])
  })

  it('treats a lone minus sign as plain text', () => {
    expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
  })

  it('negates an operator term with a leading minus', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('negates a plain word with a leading minus', () => {
    expect(parseSearch('-welcome')).toEqual([{ negated: true, field: 'any', text: 'welcome' }])
  })

  it('negates a quoted phrase with a leading minus', () => {
    expect(parseSearch('-"password reset"')).toEqual([
      { negated: true, field: 'any', text: 'password reset' },
    ])
  })

  it('negates a quoted operator value with a leading minus', () => {
    expect(parseSearch('-subject:"password reset"')).toEqual([
      { negated: true, field: 'subject', text: 'password reset' },
    ])
  })

  it('negates is:read with a leading minus', () => {
    expect(parseSearch('-is:read')).toEqual([{ negated: true, field: 'read', read: true }])
  })

  it('keeps the order of the terms as typed', () => {
    expect(parseSearch('from:alice welcome -is:read')).toEqual([
      { negated: false, field: 'from', text: 'alice' },
      { negated: false, field: 'any', text: 'welcome' },
      { negated: true, field: 'read', read: true },
    ])
  })

  it('does not throw on malformed input', () => {
    expect(() => parseSearch('from:" "" -"" "')).not.toThrow()
    expect(() => parseSearch('"')).not.toThrow()
  })
})

describe('matchesSearch', () => {
  it('matches every email when there are no terms', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
    expect(matches(makeEmail(), '   ')).toBe(true)
  })

  it('matches a plain term in the subject case-insensitively', () => {
    expect(matches(makeEmail({ subject: 'Welcome aboard' }), 'WELCOME')).toBe(true)
  })

  it('matches a plain term as a substring of a field', () => {
    expect(matches(makeEmail({ subject: 'Welcome aboard' }), 'come')).toBe(true)
  })

  it('matches a plain term in the From address', () => {
    expect(matches(makeEmail({ from: [ALICE] }), 'alice')).toBe(true)
  })

  it('matches a plain term in the From display name', () => {
    expect(matches(makeEmail({ from: [ALICE] }), 'smith')).toBe(true)
  })

  it('matches a plain term in To', () => {
    expect(matches(makeEmail({ to: [BOB] }), 'bob')).toBe(true)
  })

  it('matches a plain term in Cc', () => {
    expect(matches(makeEmail({ cc: [CAROL] }), 'carol')).toBe(true)
  })

  it('matches a plain term in the plain text body', () => {
    expect(matches(makeEmail({ text: 'Click to unsubscribe' }), 'unsubscribe')).toBe(true)
  })

  it('does not match a plain term that appears only in the HTML body', () => {
    expect(matches(makeEmail({ html: '<p>secret</p>' }), 'secret')).toBe(false)
  })

  it('does not match a plain term that appears in no searched field', () => {
    const email = makeEmail({ subject: 'Hello', from: [ALICE], text: 'Hi' })
    expect(matches(email, 'invoice')).toBe(false)
  })

  it('matches a quoted phrase only when its words are adjacent and in order', () => {
    expect(matches(makeEmail({ subject: 'Reset your password' }), '"password reset"')).toBe(false)
    expect(matches(makeEmail({ subject: 'Your password reset link' }), '"password reset"')).toBe(
      true
    )
  })

  it('matches from: against the From address', () => {
    expect(matches(makeEmail({ from: [ALICE] }), 'from:alice')).toBe(true)
  })

  it('matches from: against the From display name', () => {
    expect(matches(makeEmail({ from: [ALICE] }), 'from:smith')).toBe(true)
  })

  it('does not match from: against To or Cc entries', () => {
    expect(matches(makeEmail({ to: [ALICE], cc: [ALICE] }), 'from:alice')).toBe(false)
  })

  it('matches to: against To entries', () => {
    expect(matches(makeEmail({ to: [BOB] }), 'to:bob')).toBe(true)
  })

  it('matches to: against Cc entries', () => {
    expect(matches(makeEmail({ cc: [CAROL] }), 'to:carol')).toBe(true)
  })

  it('does not match to: against the From address', () => {
    expect(matches(makeEmail({ from: [BOB] }), 'to:bob')).toBe(false)
  })

  it('matches an address without a display name by its address', () => {
    expect(matches(makeEmail({ from: [{ address: 'dave@example.com' }] }), 'from:dave')).toBe(true)
  })

  it('matches subject: only against the subject', () => {
    expect(matches(makeEmail({ subject: 'Invoice 42' }), 'subject:invoice')).toBe(true)
    expect(matches(makeEmail({ text: 'Invoice attached' }), 'subject:invoice')).toBe(false)
  })

  it('matches body: only against the plain text body', () => {
    expect(matches(makeEmail({ text: 'Click to unsubscribe' }), 'body:unsubscribe')).toBe(true)
    expect(matches(makeEmail({ subject: 'unsubscribe' }), 'body:unsubscribe')).toBe(false)
  })

  it('matches is:read only for read emails', () => {
    expect(matches(makeEmail({ read: true }), 'is:read')).toBe(true)
    expect(matches(makeEmail({ read: false }), 'is:read')).toBe(false)
  })

  it('matches is:unread only for unread emails', () => {
    expect(matches(makeEmail({ read: false }), 'is:unread')).toBe(true)
    expect(matches(makeEmail({ read: true }), 'is:unread')).toBe(false)
  })

  it('matches has:attachment only when there is at least one attachment', () => {
    expect(matches(makeEmail({ attachments: [] }), 'has:attachment')).toBe(false)
    expect(matches(makeEmail({ attachments: [ATTACHMENT] }), 'has:attachment')).toBe(true)
  })

  it('matches larger: only for sizes strictly above the bound', () => {
    expect(matches(makeEmail({ size: 102400 }), 'larger:100kb')).toBe(false)
    expect(matches(makeEmail({ size: 102401 }), 'larger:100kb')).toBe(true)
  })

  it('matches smaller: only for sizes strictly below the bound', () => {
    expect(matches(makeEmail({ size: 1048576 }), 'smaller:1mb')).toBe(false)
    expect(matches(makeEmail({ size: 1048575 }), 'smaller:1mb')).toBe(true)
  })

  it('matches before: only for times before the start of that day in UTC', () => {
    expect(
      matches(makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') }), 'before:2026-01-31')
    ).toBe(true)
    expect(
      matches(makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') }), 'before:2026-01-31')
    ).toBe(false)
  })

  it('matches after: for times at or after the start of that day in UTC', () => {
    expect(
      matches(makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') }), 'after:2026-01-31')
    ).toBe(true)
    expect(
      matches(makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') }), 'after:2026-01-31')
    ).toBe(false)
  })

  it('matches an impossible date as literal text', () => {
    expect(matches(makeEmail({ subject: 'Meeting before:2026-02-30' }), 'before:2026-02-30')).toBe(
      true
    )
    expect(matches(makeEmail({ subject: 'Meeting' }), 'before:2026-02-30')).toBe(false)
  })

  it('matches a URL as literal text', () => {
    expect(matches(makeEmail({ text: 'see https://example.com' }), 'https://example.com')).toBe(
      true
    )
  })

  it('negates an operator term with a leading minus', () => {
    expect(matches(makeEmail({ from: [ALICE] }), '-from:alice')).toBe(false)
    expect(matches(makeEmail({ from: [BOB] }), '-from:alice')).toBe(true)
  })

  it('negates a plain word with a leading minus', () => {
    expect(matches(makeEmail({ subject: 'Welcome' }), '-welcome')).toBe(false)
    expect(matches(makeEmail({ subject: 'Hello' }), '-welcome')).toBe(true)
  })

  it('requires every term to match', () => {
    const email = makeEmail({ from: [ALICE], subject: 'Invoice' })
    expect(matches(email, 'from:alice subject:invoice')).toBe(true)
    expect(matches(email, 'from:alice subject:receipt')).toBe(false)
  })

  it('combines a negated read flag with a positive term', () => {
    expect(matches(makeEmail({ from: [ALICE], read: false }), 'from:alice -is:read')).toBe(true)
    expect(matches(makeEmail({ from: [ALICE], read: true }), 'from:alice -is:read')).toBe(false)
  })

  it('combines a quoted phrase with has:attachment', () => {
    const search = '"password reset" has:attachment'
    expect(
      matches(makeEmail({ subject: 'Password reset', attachments: [ATTACHMENT] }), search)
    ).toBe(true)
    expect(matches(makeEmail({ subject: 'Password reset', attachments: [] }), search)).toBe(false)
  })

  it('combines a size bound with a date bound', () => {
    const email = makeEmail({ size: 102401, time: new Date('2026-01-31T00:00:00.000Z') })
    expect(matches(email, 'larger:100kb after:2026-01-31')).toBe(true)
    expect(matches(email, 'larger:100kb before:2026-01-31')).toBe(false)
  })
})
