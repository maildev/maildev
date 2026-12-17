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
    size: 1000,
    sizeHuman: '1 KB',
    from: [{ address: 'alice@example.com', name: 'Alice Smith' }],
    to: [{ address: 'bob@example.org', name: 'Bob Jones' }],
    text: 'The numbers look good this quarter',
    headers: {},
    attachments: [],
    envelope: {
      from: { address: 'alice@example.com' },
      to: [{ address: 'bob@example.org' }],
    },
    ...overrides,
  }
}

describe('parseSearch', () => {
  it('should return no terms for an empty search', () => {
    expect(parseSearch('')).toEqual([])
  })

  it('should return no terms for a whitespace-only search', () => {
    expect(parseSearch('   \t  ')).toEqual([])
  })

  it('should parse a plain word as an any-field term', () => {
    expect(parseSearch('invoice')).toEqual([{ negated: false, field: 'any', text: 'invoice' }])
  })

  it('should parse several words as separate terms', () => {
    const terms = parseSearch('invoice paid')
    expect(terms).toEqual([
      { negated: false, field: 'any', text: 'invoice' },
      { negated: false, field: 'any', text: 'paid' },
    ])
  })

  it('should parse the from operator', () => {
    expect(parseSearch('from:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('should parse the to, subject and body operators', () => {
    expect(parseSearch('to:bob subject:report body:numbers')).toEqual([
      { negated: false, field: 'to', text: 'bob' },
      { negated: false, field: 'subject', text: 'report' },
      { negated: false, field: 'body', text: 'numbers' },
    ])
  })

  it('should parse is:read and is:unread', () => {
    expect(parseSearch('is:read')).toEqual([{ negated: false, field: 'read', read: true }])
    expect(parseSearch('is:unread')).toEqual([{ negated: false, field: 'read', read: false }])
  })

  it('should parse has:attachment', () => {
    expect(parseSearch('has:attachment')).toEqual([{ negated: false, field: 'attachment' }])
  })

  it('should parse larger and smaller with a plain byte count', () => {
    expect(parseSearch('larger:500')).toEqual([{ negated: false, field: 'larger', bytes: 500 }])
    expect(parseSearch('smaller:500')).toEqual([{ negated: false, field: 'smaller', bytes: 500 }])
  })

  it('should parse before and after with a day', () => {
    expect(parseSearch('before:2024-01-02')).toEqual([
      { negated: false, field: 'before', time: Date.UTC(2024, 0, 2) },
    ])
    expect(parseSearch('after:2024-01-02')).toEqual([
      { negated: false, field: 'after', time: Date.UTC(2024, 0, 2) },
    ])
  })

  it('should mark a term negated when it starts with a minus', () => {
    expect(parseSearch('-spam')).toEqual([{ negated: true, field: 'any', text: 'spam' }])
  })

  it('should negate an operator term', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('should negate only the term that has the minus', () => {
    const terms = parseSearch('-spam keep')
    expect(terms).toEqual([
      { negated: true, field: 'any', text: 'spam' },
      { negated: false, field: 'any', text: 'keep' },
    ])
  })

  it('should keep a quoted phrase as one term', () => {
    expect(parseSearch('"hello world"')).toEqual([
      { negated: false, field: 'any', text: 'hello world' },
    ])
  })

  it('should allow a quoted value for an operator', () => {
    expect(parseSearch('subject:"quarterly report"')).toEqual([
      { negated: false, field: 'subject', text: 'quarterly report' },
    ])
  })

  it('should treat an unknown operator as plain text', () => {
    expect(parseSearch('foo:bar')).toEqual([{ negated: false, field: 'any', text: 'foo:bar' }])
  })

  it('should treat an invalid is value as plain text', () => {
    expect(parseSearch('is:maybe')).toEqual([{ negated: false, field: 'any', text: 'is:maybe' }])
  })

  it('should treat an invalid has value as plain text', () => {
    expect(parseSearch('has:wings')).toEqual([{ negated: false, field: 'any', text: 'has:wings' }])
  })

  it('should treat a non-numeric size as plain text', () => {
    expect(parseSearch('larger:abc')).toEqual([
      { negated: false, field: 'any', text: 'larger:abc' },
    ])
  })

  it('should treat a malformed date as plain text', () => {
    expect(parseSearch('before:yesterday')).toEqual([
      { negated: false, field: 'any', text: 'before:yesterday' },
    ])
  })

  it('should treat an impossible calendar date as plain text', () => {
    expect(parseSearch('after:2024-13-45')).toEqual([
      { negated: false, field: 'any', text: 'after:2024-13-45' },
    ])
  })

  it('should not throw on odd input', () => {
    const inputs = [
      '"',
      '""',
      '-',
      '--',
      ':',
      'a:',
      ':a',
      '"unterminated',
      'from:',
      '-"',
      '-from:"',
    ]
    for (const input of inputs) {
      expect(() => parseSearch(input)).not.toThrow()
    }
  })

  it('should keep negation and an invalid operator together as plain text', () => {
    const terms = parseSearch('-is:maybe')
    expect(terms).toHaveLength(1)
    expect(terms[0]?.negated).toBe(true)
    expect(terms[0]?.field).toBe('any')
  })
})

describe('matchesSearch', () => {
  it('should match every email when the term list is empty', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
  })

  it('should match an any term against the subject', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'quarterly' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should not match an any term that appears nowhere', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'zebra' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should invert the result of a negated term', () => {
    const present: SearchTerm[] = [{ negated: true, field: 'any', text: 'quarterly' }]
    const absent: SearchTerm[] = [{ negated: true, field: 'any', text: 'zebra' }]
    expect(matchesSearch(makeEmail(), present)).toBe(false)
    expect(matchesSearch(makeEmail(), absent)).toBe(true)
  })

  it('should require every term to match', () => {
    const terms: SearchTerm[] = [
      { negated: false, field: 'subject', text: 'report' },
      { negated: false, field: 'subject', text: 'zebra' },
    ]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should match when all terms match', () => {
    const terms: SearchTerm[] = [
      { negated: false, field: 'subject', text: 'report' },
      { negated: false, field: 'from', text: 'alice' },
    ]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should match from against the sender address', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'from', text: 'alice@example.com' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should match from against the sender name', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'from', text: 'Smith' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should not match from against a recipient', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'from', text: 'bob' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should match to against a recipient but not the sender', () => {
    const hit: SearchTerm[] = [{ negated: false, field: 'to', text: 'bob' }]
    const miss: SearchTerm[] = [{ negated: false, field: 'to', text: 'alice' }]
    expect(matchesSearch(makeEmail(), hit)).toBe(true)
    expect(matchesSearch(makeEmail(), miss)).toBe(false)
  })

  it('should match subject case-insensitively', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'subject', text: 'QUARTERLY' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should not match subject against the body', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'subject', text: 'numbers' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
  })

  it('should match body against the text body', () => {
    const hit: SearchTerm[] = [{ negated: false, field: 'body', text: 'numbers' }]
    const miss: SearchTerm[] = [{ negated: false, field: 'body', text: 'Quarterly report' }]
    expect(matchesSearch(makeEmail(), hit)).toBe(true)
    expect(matchesSearch(makeEmail(), miss)).toBe(false)
  })

  it('should not match body when the email has no text', () => {
    const email = makeEmail()
    delete email.text
    const terms: SearchTerm[] = [{ negated: false, field: 'body', text: 'numbers' }]
    expect(matchesSearch(email, terms)).toBe(false)
  })

  it('should match read state', () => {
    const unread: SearchTerm[] = [{ negated: false, field: 'read', read: false }]
    const read: SearchTerm[] = [{ negated: false, field: 'read', read: true }]
    expect(matchesSearch(makeEmail({ read: false }), unread)).toBe(true)
    expect(matchesSearch(makeEmail({ read: false }), read)).toBe(false)
    expect(matchesSearch(makeEmail({ read: true }), read)).toBe(true)
  })

  it('should match attachment only when the email has attachments', () => {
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

  it('should match larger for a bigger email only', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'larger', bytes: 500 }]
    expect(matchesSearch(makeEmail({ size: 2000 }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ size: 100 }), terms)).toBe(false)
  })

  it('should match smaller for a smaller email only', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'smaller', bytes: 500 }]
    expect(matchesSearch(makeEmail({ size: 100 }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ size: 2000 }), terms)).toBe(false)
  })

  it('should match before for an earlier email only', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'before', time: Date.UTC(2024, 6, 1) }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
    const late = makeEmail({ time: new Date('2024-08-01T00:00:00.000Z') })
    expect(matchesSearch(late, terms)).toBe(false)
  })

  it('should match after for a later email only', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'after', time: Date.UTC(2024, 0, 1) }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
    const early = makeEmail({ time: new Date('2023-01-01T00:00:00.000Z') })
    expect(matchesSearch(early, terms)).toBe(false)
  })

  it('should negate an operator term', () => {
    const terms: SearchTerm[] = [{ negated: true, field: 'from', text: 'alice' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(false)
    expect(matchesSearch(makeEmail({ from: [{ address: 'carol@example.net' }] }), terms)).toBe(true)
  })
})

describe('parseSearch with matchesSearch', () => {
  it('should find an email by sender and exclude it by negated subject', () => {
    const email = makeEmail()
    expect(matchesSearch(email, parseSearch('from:alice subject:report'))).toBe(true)
    expect(matchesSearch(email, parseSearch('from:alice -subject:report'))).toBe(false)
  })

  it('should match everything for a blank search', () => {
    expect(matchesSearch(makeEmail(), parseSearch('  '))).toBe(true)
  })

  it('should match an unread email for is:unread and not for is:read', () => {
    const email = makeEmail({ read: false })
    expect(matchesSearch(email, parseSearch('is:unread'))).toBe(true)
    expect(matchesSearch(email, parseSearch('is:read'))).toBe(false)
  })

  it('should search an invalid operator as text', () => {
    const email = makeEmail({ subject: 'is:maybe later' })
    expect(matchesSearch(email, parseSearch('is:maybe'))).toBe(true)
  })
})
