import { describe, it, expect } from 'vitest'
import { parseSearch, matchesSearch } from '../utils/search.js'
import type { Email } from '../types/index.js'

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date('2024-06-01T12:00:00.000Z'),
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
  it('should return no terms when the search is blank', () => {
    expect(parseSearch('')).toEqual([])
    expect(parseSearch('   ')).toEqual([])
  })

  it.each(['"', ':', 'from:', '"unclosed', 'is:', 'has:', 'before:', '-', '-:', '""'])(
    'should never throw on malformed input %j',
    (input) => {
      expect(() => parseSearch(input)).not.toThrow()
    }
  )

  it('should treat a bare word as a text term for any field', () => {
    expect(parseSearch('invoice')).toMatchObject([{ field: 'any', text: 'invoice' }])
  })

  it('should treat an unknown operator as plain text', () => {
    expect(parseSearch('foo:bar')).toMatchObject([{ field: 'any', text: 'foo:bar' }])
  })

  it('should treat an operator with an empty value as plain text', () => {
    expect(parseSearch('from:')).toMatchObject([{ field: 'any', text: 'from:' }])
  })

  it('should treat an is value other than read or unread as plain text', () => {
    expect(parseSearch('is:maybe')).toMatchObject([{ field: 'any', text: 'is:maybe' }])
  })

  it('should treat a has value other than attachment as plain text', () => {
    expect(parseSearch('has:image')).toMatchObject([{ field: 'any', text: 'has:image' }])
  })

  it('should treat a size that is not a number as plain text', () => {
    expect(parseSearch('larger:big')).toMatchObject([{ field: 'any', text: 'larger:big' }])
  })

  it('should treat a date that is not YYYY-MM-DD as plain text', () => {
    expect(parseSearch('after:2024-6-1')).toMatchObject([{ field: 'any', text: 'after:2024-6-1' }])
  })

  it('should treat a date that does not exist as plain text', () => {
    expect(parseSearch('before:2024-13-45')).toMatchObject([
      { field: 'any', text: 'before:2024-13-45' },
    ])
  })

  it('should keep the sender address as the from value', () => {
    expect(parseSearch('from:alice@example.com')).toMatchObject([
      { field: 'from', text: 'alice@example.com' },
    ])
  })

  it('should keep the recipient as the to value', () => {
    expect(parseSearch('to:bob')).toMatchObject([{ field: 'to', text: 'bob' }])
  })

  it('should keep the text as the subject value', () => {
    expect(parseSearch('subject:invoice')).toMatchObject([{ field: 'subject', text: 'invoice' }])
  })

  it('should keep the text as the body value', () => {
    expect(parseSearch('body:thanks')).toMatchObject([{ field: 'body', text: 'thanks' }])
  })

  it('should set read to true for is:read', () => {
    expect(parseSearch('is:read')).toMatchObject([{ field: 'read', read: true }])
  })

  it('should set read to false for is:unread', () => {
    expect(parseSearch('is:unread')).toMatchObject([{ field: 'read', read: false }])
  })

  it('should produce an attachment term for has:attachment', () => {
    expect(parseSearch('has:attachment')).toMatchObject([{ field: 'attachment' }])
  })

  it('should read a larger byte count as bytes', () => {
    expect(parseSearch('larger:2048')).toMatchObject([{ field: 'larger', bytes: 2048 }])
  })

  it('should read a smaller byte count as bytes', () => {
    expect(parseSearch('smaller:500')).toMatchObject([{ field: 'smaller', bytes: 500 }])
  })

  it('should produce a numeric time for before', () => {
    expect(parseSearch('before:2024-06-01')).toMatchObject([
      { field: 'before', time: expect.any(Number) },
    ])
  })

  it('should produce a numeric time for after', () => {
    expect(parseSearch('after:2024-06-01')).toMatchObject([
      { field: 'after', time: expect.any(Number) },
    ])
  })

  it('should return every term of a mixed search in order', () => {
    expect(parseSearch('from:alice invoice is:unread')).toMatchObject([
      { field: 'from', text: 'alice' },
      { field: 'any', text: 'invoice' },
      { field: 'read', read: false },
    ])
  })
})

describe('matchesSearch', () => {
  it('should match every email when there are no terms', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
  })

  it('should match every email when the parsed search is blank', () => {
    expect(matchesSearch(makeEmail(), parseSearch(''))).toBe(true)
  })

  it('should match only when every term matches', () => {
    const email = makeEmail({ read: false, from: [{ address: 'alice@example.com' }] })

    expect(matchesSearch(email, parseSearch('from:alice is:unread'))).toBe(true)
    expect(matchesSearch(email, parseSearch('from:alice is:read'))).toBe(false)
    expect(matchesSearch(email, parseSearch('from:bob is:unread'))).toBe(false)
  })

  it('should match from against a sender address substring', () => {
    const email = makeEmail({ from: [{ address: 'alice@example.com' }] })

    expect(matchesSearch(email, parseSearch('from:alice@example'))).toBe(true)
    expect(matchesSearch(email, parseSearch('from:carol'))).toBe(false)
  })

  it('should match from against a sender display name', () => {
    const email = makeEmail({ from: [{ address: 'a@example.com', name: 'Alice Smith' }] })

    expect(matchesSearch(email, parseSearch('from:smith'))).toBe(true)
  })

  it('should match to against recipients but not senders', () => {
    const email = makeEmail({
      from: [{ address: 'alice@example.com' }],
      to: [{ address: 'bob@example.com' }],
    })

    expect(matchesSearch(email, parseSearch('to:bob'))).toBe(true)
    expect(matchesSearch(email, parseSearch('to:alice'))).toBe(false)
  })

  it('should match subject case-insensitively', () => {
    const email = makeEmail({ subject: 'Your Invoice 42' })

    expect(matchesSearch(email, parseSearch('subject:invoice'))).toBe(true)
    expect(matchesSearch(email, parseSearch('subject:receipt'))).toBe(false)
  })

  it('should match body against the plain text body only', () => {
    const email = makeEmail({ subject: 'Hello', text: 'Thanks for the update' })

    expect(matchesSearch(email, parseSearch('body:update'))).toBe(true)
    expect(matchesSearch(email, parseSearch('subject:update'))).toBe(false)
  })

  it('should not match body when the email has no plain text body', () => {
    const email = makeEmail({ html: '<p>anything</p>' })

    expect(matchesSearch(email, parseSearch('body:anything'))).toBe(false)
  })

  it('should match free text against the subject', () => {
    const email = makeEmail({ subject: 'Quarterly report' })

    expect(matchesSearch(email, parseSearch('quarterly'))).toBe(true)
  })

  it('should match free text against a participant', () => {
    const email = makeEmail({ to: [{ address: 'bob@example.com', name: 'Bob' }] })

    expect(matchesSearch(email, parseSearch('bob'))).toBe(true)
  })

  it('should match free text against the plain text body', () => {
    const email = makeEmail({ text: 'Please find the agenda attached' })

    expect(matchesSearch(email, parseSearch('agenda'))).toBe(true)
  })

  it('should match free text case-insensitively', () => {
    const email = makeEmail({ subject: 'Invoice' })

    expect(matchesSearch(email, parseSearch('INVOICE'))).toBe(true)
  })

  it('should match is:read only for read emails', () => {
    const email = makeEmail({ read: true })

    expect(matchesSearch(email, parseSearch('is:read'))).toBe(true)
    expect(matchesSearch(email, parseSearch('is:unread'))).toBe(false)
  })

  it('should match has:attachment for an email with attachments', () => {
    const email = makeEmail({
      attachments: [
        {
          filename: 'a.pdf',
          generatedFileName: 'deadbeef',
          contentType: 'application/pdf',
          contentDisposition: 'attachment',
        },
      ],
    })

    expect(matchesSearch(email, parseSearch('has:attachment'))).toBe(true)
  })

  it('should not match has:attachment for an email without attachments', () => {
    expect(matchesSearch(makeEmail(), parseSearch('has:attachment'))).toBe(false)
  })

  it('should match larger for an email well above the byte count', () => {
    const email = makeEmail({ size: 5000 })

    expect(matchesSearch(email, parseSearch('larger:1000'))).toBe(true)
    expect(matchesSearch(email, parseSearch('larger:10000'))).toBe(false)
  })

  it('should match smaller for an email well below the byte count', () => {
    const email = makeEmail({ size: 5000 })

    expect(matchesSearch(email, parseSearch('smaller:10000'))).toBe(true)
    expect(matchesSearch(email, parseSearch('smaller:1000'))).toBe(false)
  })

  it('should match before for an email received years before the day', () => {
    const email = makeEmail({ time: new Date('2020-01-01T00:00:00.000Z') })

    expect(matchesSearch(email, parseSearch('before:2024-06-01'))).toBe(true)
    expect(matchesSearch(email, parseSearch('after:2024-06-01'))).toBe(false)
  })

  it('should match after for an email received years after the day', () => {
    const email = makeEmail({ time: new Date('2026-01-01T00:00:00.000Z') })

    expect(matchesSearch(email, parseSearch('after:2024-06-01'))).toBe(true)
    expect(matchesSearch(email, parseSearch('before:2024-06-01'))).toBe(false)
  })

  it('should require a date term and a size term to both match', () => {
    const email = makeEmail({ time: new Date('2026-01-01T00:00:00.000Z'), size: 5000 })

    expect(matchesSearch(email, parseSearch('after:2024-06-01 larger:1000'))).toBe(true)
    expect(matchesSearch(email, parseSearch('after:2024-06-01 smaller:1000'))).toBe(false)
  })

  it('should require a sender and an attachment to both match', () => {
    const email = makeEmail({ from: [{ address: 'alice@example.com' }] })

    expect(matchesSearch(email, parseSearch('from:alice has:attachment'))).toBe(false)
  })
})
