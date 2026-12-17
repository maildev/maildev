import { describe, it, expect } from 'vitest'
import { matchesSearch, parseSearch } from '../utils/search.js'
import type { SearchTerm } from '../utils/search.js'
import type { Attachment, Email } from '../types/index.js'

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date('2026-06-15T12:00:00.000Z'),
    read: false,
    subject: 'Quarterly report',
    source: '/tmp/abc12345.eml',
    size: 1000,
    sizeHuman: '1 KB',
    from: [{ address: 'alice@example.com', name: 'Alice Smith' }],
    to: [{ address: 'bob@example.com' }],
    headers: {},
    attachments: [],
    envelope: { from: { address: 'alice@example.com' }, to: [{ address: 'bob@example.com' }] },
    ...overrides,
  }
}

const attachment: Attachment = {
  filename: 'notes.txt',
  generatedFileName: 'a1b2c3',
  contentType: 'text/plain',
  contentDisposition: 'attachment',
}

describe('parseSearch', () => {
  it('should return no terms when the search is blank', () => {
    expect(parseSearch('')).toEqual([])
    expect(parseSearch('   ')).toEqual([])
  })

  it('should parse a plain word as a free-text term', () => {
    expect(parseSearch('invoice')).toEqual([{ negated: false, field: 'any', text: 'invoice' }])
  })

  it('should create one free-text term per plain word', () => {
    expect(parseSearch('invoice march')).toEqual([
      { negated: false, field: 'any', text: 'invoice' },
      { negated: false, field: 'any', text: 'march' },
    ])
  })

  it('should keep an unknown operator name as plain text', () => {
    expect(parseSearch('colour:blue')).toEqual([
      { negated: false, field: 'any', text: 'colour:blue' },
    ])
  })

  it('should treat an operator name without a colon as plain text', () => {
    expect(parseSearch('from')).toEqual([{ negated: false, field: 'any', text: 'from' }])
  })

  it('should never throw on malformed input', () => {
    for (const input of ['"', ':', '-', 'from:', 'from:"', '"unterminated']) {
      expect(() => parseSearch(input)).not.toThrow()
    }
  })
})

describe('matchesSearch', () => {
  it('should match every email when the list of terms is empty', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
  })

  it('should match a free-text term against the subject ignoring case', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'QUARTERLY' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should match a free-text term against the plain text body', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'budget' }]
    expect(matchesSearch(makeEmail({ text: 'The budget is attached' }), terms)).toBe(true)
  })

  it('should match a free-text term against a sender display name', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'smith' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should match a free-text term against a recipient address', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'bob@example' }]
    expect(matchesSearch(makeEmail(), terms)).toBe(true)
  })

  it('should not match a free-text term found in none of the searched fields', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'any', text: 'invoice' }]
    expect(matchesSearch(makeEmail({ text: 'Nothing relevant' }), terms)).toBe(false)
  })

  it('should match the from field against the sender address or name', () => {
    expect(
      matchesSearch(makeEmail(), [{ negated: false, field: 'from', text: 'alice@example' }])
    ).toBe(true)
    expect(
      matchesSearch(makeEmail(), [{ negated: false, field: 'from', text: 'alice smith' }])
    ).toBe(true)
  })

  it('should not match the from field against recipients only', () => {
    expect(matchesSearch(makeEmail(), [{ negated: false, field: 'from', text: 'bob' }])).toBe(false)
  })

  it('should match the to field against recipients only', () => {
    expect(matchesSearch(makeEmail(), [{ negated: false, field: 'to', text: 'bob' }])).toBe(true)
    expect(matchesSearch(makeEmail(), [{ negated: false, field: 'to', text: 'alice' }])).toBe(false)
  })

  it('should match the subject field against the subject only', () => {
    expect(matchesSearch(makeEmail(), [{ negated: false, field: 'subject', text: 'REPORT' }])).toBe(
      true
    )
    expect(matchesSearch(makeEmail(), [{ negated: false, field: 'subject', text: 'alice' }])).toBe(
      false
    )
  })

  it('should match the body field against the plain text body only', () => {
    const email = makeEmail({ text: 'The budget is attached' })
    expect(matchesSearch(email, [{ negated: false, field: 'body', text: 'budget' }])).toBe(true)
    expect(matchesSearch(email, [{ negated: false, field: 'body', text: 'quarterly' }])).toBe(false)
  })

  it('should match a read term against the read state of the email', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'read', read: false }]
    expect(matchesSearch(makeEmail({ read: false }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ read: true }), terms)).toBe(false)
  })

  it('should match an attachment term only when the email has attachments', () => {
    const terms: SearchTerm[] = [{ negated: false, field: 'attachment' }]
    expect(matchesSearch(makeEmail({ attachments: [attachment] }), terms)).toBe(true)
    expect(matchesSearch(makeEmail({ attachments: [] }), terms)).toBe(false)
  })

  it('should match a larger term when the email is bigger than the bytes', () => {
    expect(
      matchesSearch(makeEmail({ size: 1000 }), [{ negated: false, field: 'larger', bytes: 500 }])
    ).toBe(true)
    expect(
      matchesSearch(makeEmail({ size: 1000 }), [{ negated: false, field: 'larger', bytes: 5000 }])
    ).toBe(false)
  })

  it('should match a smaller term when the email is smaller than the bytes', () => {
    expect(
      matchesSearch(makeEmail({ size: 1000 }), [{ negated: false, field: 'smaller', bytes: 5000 }])
    ).toBe(true)
    expect(
      matchesSearch(makeEmail({ size: 1000 }), [{ negated: false, field: 'smaller', bytes: 500 }])
    ).toBe(false)
  })

  it('should match a before term when the email was received earlier than the time', () => {
    const email = makeEmail({ time: new Date('2026-06-15T12:00:00.000Z') })
    expect(
      matchesSearch(email, [{ negated: false, field: 'before', time: Date.UTC(2026, 5, 20) }])
    ).toBe(true)
    expect(
      matchesSearch(email, [{ negated: false, field: 'before', time: Date.UTC(2026, 5, 10) }])
    ).toBe(false)
  })

  it('should match an after term when the email was received later than the time', () => {
    const email = makeEmail({ time: new Date('2026-06-15T12:00:00.000Z') })
    expect(
      matchesSearch(email, [{ negated: false, field: 'after', time: Date.UTC(2026, 5, 10) }])
    ).toBe(true)
    expect(
      matchesSearch(email, [{ negated: false, field: 'after', time: Date.UTC(2026, 5, 20) }])
    ).toBe(false)
  })

  it('should match when every term matches', () => {
    const terms: SearchTerm[] = [
      { negated: false, field: 'read', read: false },
      { negated: false, field: 'attachment' },
    ]
    expect(matchesSearch(makeEmail({ read: false, attachments: [attachment] }), terms)).toBe(true)
  })

  it('should not match when one term fails even if the other terms match', () => {
    const terms: SearchTerm[] = [
      { negated: false, field: 'read', read: false },
      { negated: false, field: 'attachment' },
    ]
    expect(matchesSearch(makeEmail({ read: false, attachments: [] }), terms)).toBe(false)
    expect(matchesSearch(makeEmail({ read: true, attachments: [attachment] }), terms)).toBe(false)
  })

  it('should require every parsed word to match the email', () => {
    const email = makeEmail()
    expect(matchesSearch(email, parseSearch('quarterly report'))).toBe(true)
    expect(matchesSearch(email, parseSearch('quarterly invoice'))).toBe(false)
  })
})
