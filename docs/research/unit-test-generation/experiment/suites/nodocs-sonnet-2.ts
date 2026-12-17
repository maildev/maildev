import { describe, it, expect } from 'vitest'
import { parseSearch, matchesSearch } from '../utils/search.js'
import type { SearchTerm } from '../utils/search.js'
import type { Email } from '../types/index.js'

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date(Date.UTC(2024, 5, 15, 12, 0, 0)),
    read: false,
    subject: 'Hello',
    source: '/tmp/abc12345.eml',
    size: 1000,
    sizeHuman: '1 KB',
    from: [{ address: 'alice@example.com', name: 'Alice' }],
    to: [{ address: 'bob@example.com', name: 'Bob' }],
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

  it('should return no terms for a whitespace-only search', () => {
    expect(parseSearch('   ')).toEqual([])
  })

  it('should parse a plain word as an any term', () => {
    expect(parseSearch('invoice')).toEqual([{ negated: false, field: 'any', text: 'invoice' }])
  })

  it('should parse each plain word as its own term', () => {
    const terms = parseSearch('invoice receipt')
    expect(terms).toHaveLength(2)
    expect(terms.every((t) => t.field === 'any')).toBe(true)
  })

  it('should parse from: as a from term', () => {
    expect(parseSearch('from:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('should parse to: as a to term', () => {
    expect(parseSearch('to:bob')).toEqual([{ negated: false, field: 'to', text: 'bob' }])
  })

  it('should parse subject: as a subject term', () => {
    expect(parseSearch('subject:invoice')).toEqual([
      { negated: false, field: 'subject', text: 'invoice' },
    ])
  })

  it('should parse body: as a body term', () => {
    expect(parseSearch('body:hello')).toEqual([{ negated: false, field: 'body', text: 'hello' }])
  })

  it('should parse is:read and is:unread into the read flag', () => {
    expect(parseSearch('is:read')).toEqual([{ negated: false, field: 'read', read: true }])
    expect(parseSearch('is:unread')).toEqual([{ negated: false, field: 'read', read: false }])
  })

  it('should parse has:attachment as an attachment term', () => {
    expect(parseSearch('has:attachment')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('should parse larger: and smaller: into a byte count', () => {
    expect(parseSearch('larger:500')).toEqual([{ negated: false, field: 'larger', bytes: 500 }])
    expect(parseSearch('smaller:500')).toEqual([{ negated: false, field: 'smaller', bytes: 500 }])
  })

  it('should parse before: and after: into a timestamp for the given day', () => {
    const time = Date.UTC(2024, 0, 15)
    expect(parseSearch('before:2024-01-15')).toEqual([{ negated: false, field: 'before', time }])
    expect(parseSearch('after:2024-01-15')).toEqual([{ negated: false, field: 'after', time }])
  })

  it('should treat a non-numeric size as plain text', () => {
    expect(parseSearch('larger:abc')).toEqual([
      { negated: false, field: 'any', text: 'larger:abc' },
    ])
  })

  it('should treat an impossible date as plain text', () => {
    expect(parseSearch('before:2024-13-45')).toEqual([
      { negated: false, field: 'any', text: 'before:2024-13-45' },
    ])
  })

  it('should treat a malformed date as plain text', () => {
    expect(parseSearch('after:yesterday')).toEqual([
      { negated: false, field: 'any', text: 'after:yesterday' },
    ])
  })

  it('should treat an unknown operator as plain text', () => {
    expect(parseSearch('foo:bar')).toEqual([{ negated: false, field: 'any', text: 'foo:bar' }])
  })

  it('should treat an unknown is: state as plain text', () => {
    expect(parseSearch('is:flagged')).toEqual([
      { negated: false, field: 'any', text: 'is:flagged' },
    ])
  })

  it('should treat an operator without a value as plain text', () => {
    const terms = parseSearch('from:')
    expect(terms.every((t) => t.field === 'any')).toBe(true)
  })

  it('should mix operators and plain words in one search', () => {
    const terms = parseSearch('from:alice invoice is:unread')
    expect(terms).toEqual([
      { negated: false, field: 'from', text: 'alice' },
      { negated: false, field: 'any', text: 'invoice' },
      { negated: false, field: 'read', read: false },
    ])
  })

  it('should not throw on unusual input', () => {
    expect(() => parseSearch(':::  "" -- \\ ((')).not.toThrow()
  })
})

describe('matchesSearch', () => {
  it('should match every email for an empty term list', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
  })

  it('should match an any term against the subject', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'invoice' }]
    expect(matchesSearch(makeEmail({ subject: 'Your invoice' }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ subject: 'Welcome' }), terms)).toBe(false)
  })

  it('should match a from term against address and name, ignoring case', () => {
    const byAddress: SearchTerm[] = [{ negated: false, field: 'from', text: 'ALICE@EXAMPLE' }]
    const byName: SearchTerm[] = [{ negated: false, field: 'from', text: 'alice' }]
    const miss: SearchTerm[] = [{ negated: false, field: 'from', text: 'bob' }]
    expect(matchesSearch(makeEmail(), byAddress)).toBe(true)
    expect(matchesSearch(makeEmail(), byName)).toBe(true)
    expect(matchesSearch(makeEmail(), miss)).toBe(false)
  })

  it('should match a to term against recipients only', () => {
    const hit: SearchTerm[] = [{ negated: false, field: 'to', text: 'bob' }]
    const miss: SearchTerm[] = [{ negated: false, field: 'to', text: 'alice' }]
    expect(matchesSearch(makeEmail(), hit)).toBe(true)
    expect(matchesSearch(makeEmail(), miss)).toBe(false)
  })

  it('should match a subject term against the subject only', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'subject', text: 'report' }]
    expect(matchesSearch(makeEmail({ subject: 'Monthly Report' }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ subject: 'Hi', text: 'report inside' }), terms)).toBe(false)
  })

  it('should match a body term against the text body only', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'body', text: 'secret' }]
    expect(matchesSearch(makeEmail({ text: 'a Secret note' }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ subject: 'secret' }), terms)).toBe(false)
  })

  it('should not match a body term when the email has no text body', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'body', text: 'x' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should match a read term against the read flag', () => {
    const wantRead: SearchTerm[] = [{ negated: false, field: 'read', read: true }]
    const wantUnread: SearchTerm[] = [{ negated: false, field: 'read', read: false }]
    expect(matchesSearch(makeEmail({ read: true }), wantRead)).toBe(true)
    expect(matchesSearch(makeEmail({ read: false }), wantRead)).toBe(false)
    expect(matchesSearch(makeEmail({ read: false }), wantUnread)).toBe(true)
  })

  it('should match an attachment term only when the email has attachments', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'attachment' }]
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
    expect(matchesSearch(withFile, terms)).toBe(true)
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should match larger against emails clearly bigger than the limit', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'larger', bytes: 500 }]
    expect(matchesSearch(makeEmail({ size: 1000 }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ size: 100 }), terms)).toBe(false)
  })

  it('should match smaller against emails clearly smaller than the limit', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'smaller', bytes: 500 }]
    expect(matchesSearch(makeEmail({ size: 100 }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ size: 1000 }), terms)).toBe(false)
  })

  it('should match before against emails received earlier than the time', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'before', time: Date.UTC(2024, 5, 20) }]
    expect(matchesSearch(makeEmail({ time: new Date(Date.UTC(2024, 5, 15)) }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ time: new Date(Date.UTC(2024, 5, 25)) }), terms)).toBe(false)
  })

  it('should match after against emails received later than the time', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'after', time: Date.UTC(2024, 5, 10) }]
    expect(matchesSearch(makeEmail({ time: new Date(Date.UTC(2024, 5, 15)) }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ time: new Date(Date.UTC(2024, 5, 5)) }), terms)).toBe(false)
  })

  it('should invert the result of a negated term', () => {
    const terms: SearchTerm[] = [{ negated: true, field: 'read', read: true }]
    expect(matchesSearch(makeEmail({ read: true }), terms)).toBe(false)
    expect(matchesSearch(makeEmail({ read: false }), terms)).toBe(true)
  })

  it('should invert a negated attachment term', () => {
    const terms: SearchTerm[] = [{ negated: true, field: 'attachment' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should require every term to match', () => {
    const terms: SearchTerm[] = [
      { negated: false, field: 'from', text: 'alice' },
      { negated: false, field: 'read', read: true },
    ]
    expect(matchesSearch(makeEmail({ read: true }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ read: false }), terms)).toBe(false)
  })

  it('should combine a negated term with a positive term', () => {
    const terms: SearchTerm[] = [
      { negated: false, field: 'from', text: 'alice' },
      { negated: true, field: 'subject', text: 'spam' },
    ]
    expect(matchesSearch(makeEmail({ subject: 'Hello' }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ subject: 'Buy spam' }), terms)).toBe(false)
  })
})

describe('parseSearch with matchesSearch', () => {
  it('should find an unread email from a sender via a parsed search', () => {
    const terms = parseSearch('from:alice is:unread')
    expect(matchesSearch(makeEmail({ read: false }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ read: true }), terms)).toBe(false)
  })

  it('should match everything for a blank search', () => {
    expect(matchesSearch(makeEmail(), parseSearch('  '))).toBe(true)
  })

  it('should filter by day through a parsed before: term', () => {
    const terms = parseSearch('before:2024-06-20')
    expect(matchesSearch(makeEmail({ time: new Date(Date.UTC(2024, 5, 15)) }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ time: new Date(Date.UTC(2024, 5, 25)) }), terms)).toBe(false)
  })
})
