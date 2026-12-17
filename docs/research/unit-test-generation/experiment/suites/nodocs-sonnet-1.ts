import { describe, it, expect } from 'vitest'
import { parseSearch, matchesSearch } from '../utils/search.js'
import type { SearchTerm } from '../utils/search.js'
import type { Email } from '../types/index.js'

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date('2024-06-15T12:00:00.000Z'),
    read: false,
    subject: 'Quarterly report',
    source: '/tmp/abc12345.eml',
    size: 2000,
    sizeHuman: '2 KB',
    from: [{ address: 'alice@example.com' }],
    to: [{ address: 'bob@example.com' }],
    headers: {},
    attachments: [],
    envelope: {
      from: { address: 'alice@example.com' },
      to: [{ address: 'bob@example.com' }],
    },
    ...overrides,
  }
}

describe('parseSearch', () => {
  it('should return no terms for an empty search', () => {
    expect(parseSearch('')).toEqual([])
  })

  it('should return no terms for a blank search', () => {
    expect(parseSearch('   ')).toEqual([])
  })

  it('should parse a bare word as a plain text term', () => {
    expect(parseSearch('invoice')).toEqual([{ negated: false, field: 'any', text: 'invoice' }])
  })

  it('should parse several words into separate terms in order', () => {
    expect(parseSearch('invoice from:alice')).toEqual([
      { negated: false, field: 'any', text: 'invoice' },
      { negated: false, field: 'from', text: 'alice' },
    ])
  })

  it('should parse the from operator', () => {
    expect(parseSearch('from:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('should parse the to operator', () => {
    expect(parseSearch('to:bob')).toEqual([{ negated: false, field: 'to', text: 'bob' }])
  })

  it('should parse the subject operator', () => {
    expect(parseSearch('subject:report')).toEqual([
      { negated: false, field: 'subject', text: 'report' },
    ])
  })

  it('should parse the body operator', () => {
    expect(parseSearch('body:hello')).toEqual([{ negated: false, field: 'body', text: 'hello' }])
  })

  it('should parse is:read and is:unread', () => {
    expect(parseSearch('is:read')).toEqual([{ negated: false, field: 'read', read: true }])
    expect(parseSearch('is:unread')).toEqual([{ negated: false, field: 'read', read: false }])
  })

  it('should parse has:attachment', () => {
    expect(parseSearch('has:attachment')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('should parse larger and smaller with a plain byte count', () => {
    expect(parseSearch('larger:100')).toEqual([{ negated: false, field: 'larger', bytes: 100 }])
    expect(parseSearch('smaller:100')).toEqual([{ negated: false, field: 'smaller', bytes: 100 }])
  })

  it('should parse before and after with a calendar day', () => {
    expect(parseSearch('before:2024-01-15')).toEqual([
      { negated: false, field: 'before', time: Date.UTC(2024, 0, 15) },
    ])
    expect(parseSearch('after:2024-01-15')).toEqual([
      { negated: false, field: 'after', time: Date.UTC(2024, 0, 15) },
    ])
  })

  it('should mark a term negated when it starts with a minus', () => {
    expect(parseSearch('-invoice')).toEqual([{ negated: true, field: 'any', text: 'invoice' }])
  })

  it('should negate an operator term', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('should negate only the term that carries the minus', () => {
    expect(parseSearch('-is:read has:attachment')).toEqual([
      { negated: true, field: 'read', read: true },
      { negated: false, field: 'attachment' },
    ])
  })

  it('should keep a quoted phrase with spaces as one term', () => {
    expect(parseSearch('"hello world"')).toEqual([
      { negated: false, field: 'any', text: 'hello world' },
    ])
  })

  it('should accept a quoted value for an operator', () => {
    expect(parseSearch('subject:"quarterly report"')).toEqual([
      { negated: false, field: 'subject', text: 'quarterly report' },
    ])
  })

  it('should treat an unknown operator as plain text', () => {
    expect(parseSearch('colour:red')).toEqual([
      { negated: false, field: 'any', text: 'colour:red' },
    ])
  })

  it('should treat an invalid is value as plain text', () => {
    expect(parseSearch('is:maybe')).toEqual([{ negated: false, field: 'any', text: 'is:maybe' }])
  })

  it('should treat an invalid has value as plain text', () => {
    expect(parseSearch('has:wings')).toEqual([{ negated: false, field: 'any', text: 'has:wings' }])
  })

  it('should treat a non-numeric size as plain text', () => {
    expect(parseSearch('larger:huge')).toEqual([
      { negated: false, field: 'any', text: 'larger:huge' },
    ])
  })

  it('should treat a non-date value for before as plain text', () => {
    expect(parseSearch('before:yesterday')).toEqual([
      { negated: false, field: 'any', text: 'before:yesterday' },
    ])
  })

  it('should treat an impossible calendar day as plain text', () => {
    expect(parseSearch('after:2024-13-45')).toEqual([
      { negated: false, field: 'any', text: 'after:2024-13-45' },
    ])
  })

  it('should not throw on odd input', () => {
    for (const input of ['"', '-', ':', 'from:', '-"', '""', 'a:"b', '::', '- -']) {
      expect(() => parseSearch(input)).not.toThrow()
    }
  })
})

describe('matchesSearch', () => {
  it('should match every email when the term list is empty', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
  })

  it('should match plain text against the subject', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'quarterly' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should match plain text case-insensitively', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'QUARTERLY' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should not match plain text that appears nowhere', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'nonexistent' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should match the from field against a sender address', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'from', text: 'alice@' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should not match the from field against a recipient', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'from', text: 'bob@' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should match the to field against a recipient address', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'to', text: 'bob@' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should not match the to field against the sender', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'to', text: 'alice@' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should match the subject field against the subject only', () => {
    const email = makeEmail({ subject: 'Invoice', text: 'unrelated words' })
    expect(matchesSearch(email, [{ negated: false, field: 'subject', text: 'invoice' }])).toBe(true)
    expect(matchesSearch(email, [{ negated: false, field: 'subject', text: 'unrelated' }])).toBe(
      false
    )
  })

  it('should match the body field against the text body only', () => {
    const email = makeEmail({ subject: 'Invoice', text: 'please pay soon' })
    expect(matchesSearch(email, [{ negated: false, field: 'body', text: 'pay soon' }])).toBe(true)
    expect(matchesSearch(email, [{ negated: false, field: 'body', text: 'invoice' }])).toBe(false)
  })

  it('should not match a body term when the email has no text body', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'body', text: 'anything' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should match the read state', () => {
    const read = makeEmail({ read: true })
    const unread = makeEmail({ read: false })
    const wantRead: SearchTerm[] = [{ negated: false, field: 'read', read: true }]
    const wantUnread: SearchTerm[] = [{ negated: false, field: 'read', read: false }]
    expect(matchesSearch(read, wantRead)).toBe(true)
    expect(matchesSearch(unread, wantRead)).toBe(false)
    expect(matchesSearch(unread, wantUnread)).toBe(true)
    expect(matchesSearch(read, wantUnread)).toBe(false)
  })

  it('should match the attachment term only when the email has attachments', () => {
    const withFile = makeEmail({
      attachments: [
        {
          filename: 'a.txt',
          generatedFileName: 'x',
          contentType: 'text/plain',
          contentDisposition: 'attachment',
        },
      ],
    })
    const terms: SearchTerm[] = [{ negated: false, field: 'attachment' }]
    expect(matchesSearch(withFile, terms)).toBe(true)
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should match larger only for emails above the byte count', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'larger', bytes: 1000 }]
    expect(matchesSearch(makeEmail({ size: 5000 }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ size: 10 }), terms)).toBe(false)
  })

  it('should match smaller only for emails below the byte count', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'smaller', bytes: 1000 }]
    expect(matchesSearch(makeEmail({ size: 10 }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ size: 5000 }), terms)).toBe(false)
  })

  it('should match before only for emails received earlier than the day', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'before', time: Date.UTC(2024, 6, 1) }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
    expect(
      matchesSearch(makeEmail(), [{ negated: false, field: 'before', time: Date.UTC(2024, 0, 1) }])
    ).toBe(false)
  })

  it('should match after only for emails received later than the day', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'after', time: Date.UTC(2024, 0, 1) }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
    expect(
      matchesSearch(makeEmail(), [{ negated: false, field: 'after', time: Date.UTC(2024, 6, 1) }])
    ).toBe(false)
  })

  it('should invert a term that is negated', () => {
    const email = makeEmail()
    expect(matchesSearch(email, [{ negated: true, field: 'subject', text: 'quarterly' }])).toBe(
      false
    )
    expect(matchesSearch(email, [{ negated: true, field: 'subject', text: 'nonexistent' }])).toBe(
      true
    )
  })

  it('should invert a negated state term', () => {
    const terms: SearchTerm[] = [{ negated: true, field: 'read', read: true }]
    expect(matchesSearch(makeEmail({ read: false }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ read: true }), terms)).toBe(false)
  })

  it('should require every term to match', () => {
    const terms: SearchTerm[] = [
      { negated: false, field: 'subject', text: 'quarterly' },
      { negated: false, field: 'from', text: 'alice' },
    ]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ subject: 'Other' }), terms)).toBe(false)
  })

  it('should fail when one term matches and another does not', () => {
    const terms: SearchTerm[] = [
      { negated: false, field: 'subject', text: 'quarterly' },
      { negated: false, field: 'to', text: 'nobody' },
    ]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should combine a positive and a negated term', () => {
    const terms: SearchTerm[] = [
      { negated: false, field: 'from', text: 'alice' },
      { negated: true, field: 'read', read: true },
    ]
    expect(matchesSearch(makeEmail({ read: false }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ read: true }), terms)).toBe(false)
  })
})

describe('parseSearch with matchesSearch', () => {
  it('should find an unread email from a sender with a negated read filter', () => {
    const terms = parseSearch('from:alice -is:read')
    expect(matchesSearch(makeEmail({ read: false }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ read: true }), terms)).toBe(false)
  })

  it('should match everything for a blank search', () => {
    expect(matchesSearch(makeEmail(), parseSearch('  '))).toBe(true)
  })

  it('should search an invalid operator as plain text', () => {
    const email = makeEmail({ subject: 'is:maybe later' })
    expect(matchesSearch(email, parseSearch('is:maybe'))).toBe(true)
    expect(matchesSearch(makeEmail(), parseSearch('is:maybe'))).toBe(false)
  })
})
