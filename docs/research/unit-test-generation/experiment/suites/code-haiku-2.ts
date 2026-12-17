import { describe, it, expect } from 'vitest'
import { matchesSearch, parseSearch } from '../utils/search.js'
import type { Address, Attachment, Email } from '../types/index.js'

const ALICE: Address = { address: 'alice@example.com', name: 'Alice Smith' }
const BOB: Address = { address: 'bob@example.org' }
const ATTACHMENT: Attachment = {
  filename: 'report.pdf',
  generatedFileName: 'a1b2c3d4',
  contentType: 'application/pdf',
  contentDisposition: 'attachment',
}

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
    envelope: { from: { address: '' }, to: [] },
    ...overrides,
  }
}

function matches(email: Email, search: string): boolean {
  return matchesSearch(email, parseSearch(search))
}

describe('parseSearch', () => {
  it('returns no terms for a blank search', () => {
    expect(parseSearch('')).toEqual([])
    expect(parseSearch(' \t  ')).toEqual([])
  })

  it('splits the search on whitespace into one plain term per word', () => {
    expect(parseSearch('welcome  invoice')).toEqual([
      { negated: false, field: 'any', text: 'welcome' },
      { negated: false, field: 'any', text: 'invoice' },
    ])
  })

  it('parses from: into the from field', () => {
    expect(parseSearch('from:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('parses to: into the to field', () => {
    expect(parseSearch('to:bob')).toEqual([{ negated: false, field: 'to', text: 'bob' }])
  })

  it('parses subject: into the subject field', () => {
    expect(parseSearch('subject:invoice')).toEqual([
      { negated: false, field: 'subject', text: 'invoice' },
    ])
  })

  it('parses body: into the body field', () => {
    expect(parseSearch('body:unsubscribe')).toEqual([
      { negated: false, field: 'body', text: 'unsubscribe' },
    ])
  })

  it('parses is:read as read true and is:unread as read false', () => {
    expect(parseSearch('is:read')).toEqual([{ negated: false, field: 'read', read: true }])
    expect(parseSearch('is:unread')).toEqual([{ negated: false, field: 'read', read: false }])
  })

  it('parses has:attachment into the attachment field', () => {
    expect(parseSearch('has:attachment')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('reads a size without a unit as bytes', () => {
    expect(parseSearch('larger:100')).toEqual([{ negated: false, field: 'larger', bytes: 100 }])
    expect(parseSearch('smaller:7')).toEqual([{ negated: false, field: 'smaller', bytes: 7 }])
  })

  it('reads kb as 1024 bytes', () => {
    expect(parseSearch('larger:2kb')).toEqual([{ negated: false, field: 'larger', bytes: 2048 }])
  })

  it('reads mb as 1024 kb, which is 1048576 bytes', () => {
    expect(parseSearch('smaller:1mb')).toEqual([
      { negated: false, field: 'smaller', bytes: 1024 * 1024 },
    ])
  })

  it('reads before: and after: as the start of that day in UTC', () => {
    const startOfDay = Date.UTC(2026, 0, 31)
    expect(parseSearch('before:2026-01-31')).toEqual([
      { negated: false, field: 'before', time: startOfDay },
    ])
    expect(parseSearch('after:2026-01-31')).toEqual([
      { negated: false, field: 'after', time: startOfDay },
    ])
  })

  it('keeps whitespace inside double quotes in a plain term', () => {
    expect(parseSearch('"password reset" invoice')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
      { negated: false, field: 'any', text: 'invoice' },
    ])
  })

  it('keeps whitespace inside double quotes in an operator value', () => {
    expect(parseSearch('subject:"password reset"')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('extends a missing closing quote to the end of the search', () => {
    expect(parseSearch('"password reset invoice')).toEqual([
      { negated: false, field: 'any', text: 'password reset invoice' },
    ])
  })

  it('treats a term that starts with a quote as literal text', () => {
    expect(parseSearch('"from:alice"')).toEqual([
      { negated: false, field: 'any', text: 'from:alice' },
    ])
  })

  it('negates an operator term with a leading minus', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('negates a boolean operator term with a leading minus', () => {
    expect(parseSearch('-is:read')).toEqual([{ negated: true, field: 'read', read: true }])
  })

  it('negates a quoted phrase with a leading minus', () => {
    expect(parseSearch('-"password reset"')).toEqual([
      { negated: true, field: 'any', text: 'password reset' },
    ])
  })

  it('treats a lone minus as plain text', () => {
    expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
  })

  it('treats an unknown operator as plain text', () => {
    expect(parseSearch('foo:bar')).toEqual([{ negated: false, field: 'any', text: 'foo:bar' }])
  })

  it('treats an operator with an empty value as plain text', () => {
    expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
  })

  it('treats a URL as plain text, keeping it whole', () => {
    expect(parseSearch('https://example.com')).toEqual([
      { negated: false, field: 'any', text: 'https://example.com' },
    ])
  })

  it('treats an is: value other than read or unread as plain text', () => {
    expect(parseSearch('is:maybe')).toEqual([{ negated: false, field: 'any', text: 'is:maybe' }])
  })

  it('treats a size that is not a whole number as plain text', () => {
    expect(parseSearch('larger:1.5kb')).toEqual([
      { negated: false, field: 'any', text: 'larger:1.5kb' },
    ])
  })

  it('treats a size with a non-numeric value as plain text', () => {
    expect(parseSearch('larger:huge')).toEqual([
      { negated: false, field: 'any', text: 'larger:huge' },
    ])
  })

  it('treats a size with an unit other than b, kb or mb as plain text', () => {
    expect(parseSearch('larger:1gb')).toEqual([
      { negated: false, field: 'any', text: 'larger:1gb' },
    ])
  })

  it('treats a day that does not exist as plain text', () => {
    expect(parseSearch('before:2026-02-30')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-02-30' },
    ])
  })

  it('treats a date that is not written as YYYY-MM-DD as plain text', () => {
    expect(parseSearch('after:2026-1-5')).toEqual([
      { negated: false, field: 'any', text: 'after:2026-1-5' },
    ])
  })

  it('reads operator names case-insensitively', () => {
    expect(parseSearch('FROM:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('reads is: and has: values case-insensitively', () => {
    expect(parseSearch('IS:READ')).toEqual([{ negated: false, field: 'read', read: true }])
    expect(parseSearch('Has:Attachment')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('reads size units case-insensitively', () => {
    expect(parseSearch('larger:1KB')).toEqual([{ negated: false, field: 'larger', bytes: 1024 }])
  })

  it('does not throw on malformed input', () => {
    expect(() => parseSearch('" - : "')).not.toThrow()
    expect(() => parseSearch('"')).not.toThrow()
  })
})

describe('matchesSearch', () => {
  it('matches every email for an empty list of terms', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
    expect(matches(makeEmail(), '')).toBe(true)
  })

  it('requires every term to match', () => {
    const email = makeEmail({ subject: 'invoice', from: [ALICE] })
    expect(matches(email, 'invoice from:alice')).toBe(true)
    expect(matches(email, 'invoice from:bob')).toBe(false)
  })

  it('matches a plain term in the subject', () => {
    expect(matches(makeEmail({ subject: 'Welcome aboard' }), 'welcome')).toBe(true)
  })

  it('matches a plain term in the From address and display name', () => {
    const email = makeEmail({ from: [ALICE] })
    expect(matches(email, 'example.com')).toBe(true)
    expect(matches(email, 'smith')).toBe(true)
  })

  it('matches a plain term in the To and Cc addresses', () => {
    expect(matches(makeEmail({ to: [BOB] }), 'example.org')).toBe(true)
    expect(matches(makeEmail({ cc: [BOB] }), 'example.org')).toBe(true)
  })

  it('matches a plain term in the plain text body', () => {
    expect(matches(makeEmail({ text: 'Please unsubscribe here' }), 'unsubscribe')).toBe(true)
  })

  it('ignores the HTML body for a plain term', () => {
    expect(matches(makeEmail({ html: '<p>welcome</p>' }), 'welcome')).toBe(false)
  })

  it('matches text case-insensitively', () => {
    expect(matches(makeEmail({ subject: 'WELCOME' }), 'welcome')).toBe(true)
  })

  it('matches a term anywhere inside the field', () => {
    expect(matches(makeEmail({ subject: 'Your password reset link' }), 'pass')).toBe(true)
  })

  it('matches a quoted phrase only when its words are adjacent', () => {
    expect(matches(makeEmail({ subject: 'Your password reset link' }), '"password reset"')).toBe(
      true
    )
    expect(matches(makeEmail({ subject: 'Reset your password' }), '"password reset"')).toBe(false)
  })

  it('matches a quoted operator value as one phrase', () => {
    expect(matches(makeEmail({ from: [ALICE] }), 'from:"alice smith"')).toBe(true)
    expect(matches(makeEmail({ from: [BOB] }), 'from:"alice smith"')).toBe(false)
  })

  it('matches from: against the address or display name of a From address', () => {
    expect(matches(makeEmail({ from: [ALICE] }), 'from:alice')).toBe(true)
    expect(matches(makeEmail({ from: [ALICE] }), 'from:smith')).toBe(true)
    expect(matches(makeEmail({ from: [BOB] }), 'from:alice')).toBe(false)
  })

  it('does not match from: against To addresses', () => {
    expect(matches(makeEmail({ to: [BOB] }), 'from:bob')).toBe(false)
  })

  it('matches to: against the address or display name of a To entry', () => {
    expect(matches(makeEmail({ to: [BOB] }), 'to:bob')).toBe(true)
    expect(matches(makeEmail({ to: [ALICE] }), 'to:smith')).toBe(true)
  })

  it('matches to: against a Cc entry', () => {
    expect(matches(makeEmail({ cc: [ALICE] }), 'to:alice')).toBe(true)
  })

  it('does not match to: against the From address', () => {
    expect(matches(makeEmail({ from: [ALICE] }), 'to:alice')).toBe(false)
  })

  it('matches subject: only against the subject', () => {
    expect(matches(makeEmail({ subject: 'Invoice 42' }), 'subject:invoice')).toBe(true)
    expect(matches(makeEmail({ text: 'invoice' }), 'subject:invoice')).toBe(false)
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

  it('matches a negated is:read for unread emails', () => {
    expect(matches(makeEmail({ read: false }), '-is:read')).toBe(true)
    expect(matches(makeEmail({ read: true }), '-is:read')).toBe(false)
  })

  it('matches has:attachment only when there is at least one attachment', () => {
    expect(matches(makeEmail({ attachments: [] }), 'has:attachment')).toBe(false)
    expect(matches(makeEmail({ attachments: [ATTACHMENT] }), 'has:attachment')).toBe(true)
  })

  it('matches larger: only for emails strictly larger than the size', () => {
    expect(matches(makeEmail({ size: 99 }), 'larger:100')).toBe(false)
    expect(matches(makeEmail({ size: 100 }), 'larger:100')).toBe(false)
    expect(matches(makeEmail({ size: 101 }), 'larger:100')).toBe(true)
  })

  it('matches smaller: only for emails strictly smaller than the size', () => {
    expect(matches(makeEmail({ size: 99 }), 'smaller:100')).toBe(true)
    expect(matches(makeEmail({ size: 100 }), 'smaller:100')).toBe(false)
    expect(matches(makeEmail({ size: 101 }), 'smaller:100')).toBe(false)
  })

  it('compares larger:1kb against 1024 bytes', () => {
    expect(matches(makeEmail({ size: 1024 }), 'larger:1kb')).toBe(false)
    expect(matches(makeEmail({ size: 1025 }), 'larger:1kb')).toBe(true)
  })

  it('compares smaller:1mb against 1048576 bytes', () => {
    expect(matches(makeEmail({ size: 1024 * 1024 - 1 }), 'smaller:1mb')).toBe(true)
    expect(matches(makeEmail({ size: 1024 * 1024 }), 'smaller:1mb')).toBe(false)
  })

  it('matches before: for emails received before the start of that UTC day', () => {
    const justBefore = makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') })
    const startOfDay = makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') })
    expect(matches(justBefore, 'before:2026-01-31')).toBe(true)
    expect(matches(startOfDay, 'before:2026-01-31')).toBe(false)
  })

  it('matches after: for emails received at or after the start of that UTC day', () => {
    const startOfDay = makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') })
    const justBefore = makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') })
    expect(matches(startOfDay, 'after:2026-01-31')).toBe(true)
    expect(matches(justBefore, 'after:2026-01-31')).toBe(false)
  })

  it('takes the calendar day from UTC rather than the local offset of the time', () => {
    // 2026-01-30 23:30 at UTC-5 is 2026-01-31 04:30 UTC, so it is on the 31st
    const email = makeEmail({ time: new Date('2026-01-30T23:30:00.000-05:00') })
    expect(matches(email, 'after:2026-01-31')).toBe(true)
    expect(matches(email, 'before:2026-01-31')).toBe(false)
  })

  it('treats an impossible date as plain text when matching', () => {
    const email = makeEmail({
      subject: 'Note before:2026-02-30',
      time: new Date('2026-03-05T12:00:00.000Z'),
    })
    expect(matches(email, 'before:2026-02-30')).toBe(true)
  })

  it('excludes emails that match a negated term', () => {
    expect(matches(makeEmail({ from: [ALICE] }), '-from:alice')).toBe(false)
    expect(matches(makeEmail({ from: [BOB] }), '-from:alice')).toBe(true)
  })

  it('excludes emails that contain a negated quoted phrase', () => {
    expect(matches(makeEmail({ subject: 'Your password reset' }), '-"password reset"')).toBe(false)
    expect(matches(makeEmail({ subject: 'Your invoice' }), '-"password reset"')).toBe(true)
  })

  it('matches a quoted literal from:alice as text, not as the operator', () => {
    expect(matches(makeEmail({ text: 'from:alice' }), '"from:alice"')).toBe(true)
    expect(matches(makeEmail({ from: [ALICE] }), '"from:alice"')).toBe(false)
  })

  it('combines a plain term with a date term', () => {
    const email = makeEmail({ subject: 'invoice', time: new Date('2026-01-15T12:00:00.000Z') })
    expect(matches(email, 'invoice after:2026-01-01')).toBe(true)
    expect(matches(email, 'invoice before:2026-01-01')).toBe(false)
  })

  it('combines a size term with an attachment term', () => {
    const email = makeEmail({ size: 2048, attachments: [ATTACHMENT] })
    expect(matches(email, 'larger:1kb has:attachment')).toBe(true)
    expect(matches(email, 'larger:1kb -has:attachment')).toBe(false)
  })

  it('combines a positive and a negated term on the same email', () => {
    expect(matches(makeEmail({ from: [ALICE], read: false }), 'from:alice -is:read')).toBe(true)
    expect(matches(makeEmail({ from: [ALICE], read: true }), 'from:alice -is:read')).toBe(false)
  })

  it('looks for a URL as literal text when matching', () => {
    expect(matches(makeEmail({ subject: 'see https://example.com' }), 'https://example.com')).toBe(
      true
    )
  })
})
