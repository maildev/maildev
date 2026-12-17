import { describe, it, expect } from 'vitest'
import { parseSearch, matchesSearch } from '../utils/search.js'
import type { SearchTerm } from '../utils/search.js'
import type { Email } from '../types/index.js'

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date('2024-01-01T00:00:00.000Z'),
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

describe('parseSearch', () => {
  it('returns no terms for an empty search', () => {
    expect(parseSearch('')).toEqual([])
  })

  it('returns no terms for a whitespace-only search', () => {
    expect(parseSearch('   ')).toEqual([])
  })

  it('turns a bare word into a free-text term', () => {
    const terms = parseSearch('invoice')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'any', text: 'invoice' })
  })

  it('makes one free-text term per word, in input order', () => {
    const terms = parseSearch('invoice march')

    expect(terms).toHaveLength(2)
    expect(terms[0]).toMatchObject({ field: 'any', text: 'invoice' })
    expect(terms[1]).toMatchObject({ field: 'any', text: 'march' })
  })

  it('parses from: into a from term carrying its value', () => {
    const terms = parseSearch('from:alice@example.com')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'from', text: 'alice@example.com' })
  })

  it('parses to: into a to term carrying its value', () => {
    const terms = parseSearch('to:bob@example.com')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'to', text: 'bob@example.com' })
  })

  it('parses subject: into a subject term carrying its value', () => {
    const terms = parseSearch('subject:invoice')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'subject', text: 'invoice' })
  })

  it('parses body: into a body term carrying its value', () => {
    const terms = parseSearch('body:deadline')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'body', text: 'deadline' })
  })

  it('parses is:read into a read term with read set to true', () => {
    const terms = parseSearch('is:read')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'read', read: true })
  })

  it('parses is:unread into a read term with read set to false', () => {
    const terms = parseSearch('is:unread')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'read', read: false })
  })

  it('parses has:attachment into an attachment term', () => {
    const terms = parseSearch('has:attachment')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'attachment' })
  })

  it('parses larger: into a larger term with a numeric byte count', () => {
    const terms = parseSearch('larger:10')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'larger' })
    expect(terms[0]).toHaveProperty('bytes', expect.any(Number))
  })

  it('parses smaller: into a smaller term with a numeric byte count', () => {
    const terms = parseSearch('smaller:10')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'smaller' })
    expect(terms[0]).toHaveProperty('bytes', expect.any(Number))
  })

  it('parses before: with a calendar day into a before term with a numeric time', () => {
    const terms = parseSearch('before:2024-01-15')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'before' })
    expect(terms[0]).toHaveProperty('time', expect.any(Number))
  })

  it('parses after: with a calendar day into an after term with a numeric time', () => {
    const terms = parseSearch('after:2024-01-15')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'after' })
    expect(terms[0]).toHaveProperty('time', expect.any(Number))
  })

  it('keeps an unknown operator as plain text', () => {
    const terms = parseSearch('is:starred')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'any', text: 'is:starred' })
  })

  it('keeps has: with a value other than attachment as plain text', () => {
    const terms = parseSearch('has:file')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'any', text: 'has:file' })
  })

  it('keeps larger: with a non-numeric value as plain text', () => {
    const terms = parseSearch('larger:big')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'any', text: 'larger:big' })
  })

  it('keeps before: with a value that is not a day as plain text', () => {
    const terms = parseSearch('before:tomorrow')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'any', text: 'before:tomorrow' })
  })

  it('keeps before: with an impossible calendar day as plain text', () => {
    const terms = parseSearch('before:2024-13-45')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'any', text: 'before:2024-13-45' })
  })

  it('keeps a field operator with no value as plain text', () => {
    const terms = parseSearch('from:')

    expect(terms).toHaveLength(1)
    expect(terms[0]).toMatchObject({ field: 'any', text: 'from:' })
  })

  it('mixes operator terms and plain words in one search, in input order', () => {
    const terms = parseSearch('from:alice hello')

    expect(terms).toHaveLength(2)
    expect(terms[0]).toMatchObject({ field: 'from', text: 'alice' })
    expect(terms[1]).toMatchObject({ field: 'any', text: 'hello' })
  })

  it('does not throw on an unterminated quote', () => {
    expect(() => parseSearch('"hello')).not.toThrow()
  })

  it('does not throw on a lone colon', () => {
    expect(() => parseSearch(':')).not.toThrow()
  })

  it('does not throw on an empty quoted string', () => {
    expect(() => parseSearch('""')).not.toThrow()
  })
})

describe('matchesSearch', () => {
  it('matches every email when the term list is empty', () => {
    const email = makeEmail({ subject: 'Anything', text: 'At all' })

    expect(matchesSearch(email, [])).toBe(true)
  })

  it('matches an email whose subject contains a free-text term', () => {
    const email = makeEmail({ subject: 'Your invoice is ready' })

    expect(matchesSearch(email, parseSearch('invoice'))).toBe(true)
  })

  it('matches an email whose plain text body contains a free-text term', () => {
    const email = makeEmail({ subject: 'Update', text: 'The quarterly report is attached' })

    expect(matchesSearch(email, parseSearch('report'))).toBe(true)
  })

  it('matches an email whose participant address contains a free-text term', () => {
    const email = makeEmail({ from: [{ address: 'carol@example.com' }] })

    expect(matchesSearch(email, parseSearch('carol'))).toBe(true)
  })

  it('does not match when no searched field contains a free-text term', () => {
    const email = makeEmail({
      subject: 'Hello',
      text: 'World',
      from: [{ address: 'alice@example.com' }],
    })

    expect(matchesSearch(email, parseSearch('zebra'))).toBe(false)
  })

  it('matches when every term matches', () => {
    const email = makeEmail({ subject: 'Invoice', text: 'Payment due' })

    expect(matchesSearch(email, parseSearch('invoice payment'))).toBe(true)
  })

  it('does not match when one of two terms matches nothing', () => {
    const email = makeEmail({ subject: 'Invoice', text: 'Payment due' })

    expect(matchesSearch(email, parseSearch('invoice zebra'))).toBe(false)
  })

  it('matches when one term is found in the subject and another in a participant address', () => {
    const email = makeEmail({
      subject: 'Invoice',
      from: [{ address: 'alice@example.com' }],
    })

    expect(matchesSearch(email, parseSearch('invoice alice'))).toBe(true)
  })

  it('matches every email for a free-text term that is empty', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: '' }]
    const email = makeEmail({ subject: 'Nothing to see' })

    expect(matchesSearch(email, terms)).toBe(true)
  })

  it('matches an invalid operator token as literal text against the subject', () => {
    const email = makeEmail({ subject: 'has:file attached' })

    expect(matchesSearch(email, parseSearch('has:file'))).toBe(true)
  })

  it('does not match an invalid operator token when the literal text is absent', () => {
    const email = makeEmail({ subject: 'has file attached' })

    expect(matchesSearch(email, parseSearch('has:file'))).toBe(false)
  })
})
