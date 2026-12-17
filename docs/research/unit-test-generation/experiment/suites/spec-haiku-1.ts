import { describe, it, expect } from 'vitest'
import { parseSearch, matchesSearch } from '../utils/search.js'
import type { Address, Attachment, Email } from '../types/index.js'

// Midnight UTC at the start of 2026-01-31. Built with Date.UTC so the value
// does not depend on the time zone the tests run in.
const JAN_31_START = Date.UTC(2026, 0, 31)

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date('2026-01-15T12:00:00Z'),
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

const alice: Address = { address: 'alice@example.com', name: 'Alice Smith' }
const bob: Address = { address: 'bob@example.com', name: 'Bob Jones' }

const pdf: Attachment = {
  filename: 'report.pdf',
  generatedFileName: 'a1b2c3d4',
  contentType: 'application/pdf',
  contentDisposition: 'attachment',
}

describe('parseSearch', () => {
  describe('blank input', () => {
    it('returns no terms for an empty string', () => {
      expect(parseSearch('')).toEqual([])
    })

    it('returns no terms for whitespace only', () => {
      expect(parseSearch('   \t ')).toEqual([])
    })
  })

  describe('plain text', () => {
    it('parses a bare word as a plain text term on any field', () => {
      expect(parseSearch('welcome')).toEqual([{ negated: false, field: 'any', text: 'welcome' }])
    })

    it('splits terms on whitespace', () => {
      expect(parseSearch('welcome invoice')).toEqual([
        { negated: false, field: 'any', text: 'welcome' },
        { negated: false, field: 'any', text: 'invoice' },
      ])
    })

    it('treats a dash inside a word as plain text, not negation', () => {
      expect(parseSearch('foo-bar')).toEqual([{ negated: false, field: 'any', text: 'foo-bar' }])
    })

    it('treats a lone dash as plain text', () => {
      expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
    })
  })

  describe('double quotes', () => {
    it('keeps whitespace inside quotes in one plain text term', () => {
      expect(parseSearch('"password reset"')).toEqual([
        { negated: false, field: 'any', text: 'password reset' },
      ])
    })

    it('keeps whitespace inside quotes after an operator', () => {
      expect(parseSearch('subject:"password reset"')).toEqual([
        { negated: false, field: 'subject', text: 'password reset' },
      ])
    })

    it('extends an unclosed quote to the end of the search', () => {
      expect(parseSearch('subject:"password reset now')).toEqual([
        { negated: false, field: 'subject', text: 'password reset now' },
      ])
    })

    it('treats a term that starts with a quote as plain text even if it looks like an operator', () => {
      const terms = parseSearch('"from:alice"')
      expect(terms).toHaveLength(1)
      expect(terms[0]).toMatchObject({ negated: false, field: 'any' })
    })
  })

  describe('negation', () => {
    it('negates an operator term with a leading dash', () => {
      expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
    })

    it('negates a quoted phrase with a leading dash', () => {
      expect(parseSearch('-"password reset"')).toEqual([
        { negated: true, field: 'any', text: 'password reset' },
      ])
    })

    it('negates is:read with a leading dash', () => {
      expect(parseSearch('-is:read')).toEqual([{ negated: true, field: 'read', read: true }])
    })
  })

  describe('operators', () => {
    it('parses from: as a from term', () => {
      expect(parseSearch('from:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
    })

    it('parses to: as a to term', () => {
      expect(parseSearch('to:bob')).toEqual([{ negated: false, field: 'to', text: 'bob' }])
    })

    it('parses subject: as a subject term', () => {
      expect(parseSearch('subject:invoice')).toEqual([
        { negated: false, field: 'subject', text: 'invoice' },
      ])
    })

    it('parses body: as a body term', () => {
      expect(parseSearch('body:unsubscribe')).toEqual([
        { negated: false, field: 'body', text: 'unsubscribe' },
      ])
    })

    it('parses is:read as read true', () => {
      expect(parseSearch('is:read')).toEqual([{ negated: false, field: 'read', read: true }])
    })

    it('parses is:unread as read false', () => {
      expect(parseSearch('is:unread')).toEqual([{ negated: false, field: 'read', read: false }])
    })

    it('parses has:attachment as an attachment term', () => {
      expect(parseSearch('has:attachment')).toEqual([{ negated: false, field: 'attachment' }])
    })

    it('treats an unknown has: value as plain text', () => {
      expect(parseSearch('has:file')).toEqual([{ negated: false, field: 'any', text: 'has:file' }])
    })

    it('treats an unknown is: value as plain text', () => {
      expect(parseSearch('is:flagged')).toEqual([
        { negated: false, field: 'any', text: 'is:flagged' },
      ])
    })

    it('accepts operator names in any letter case', () => {
      expect(parseSearch('FROM:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
    })

    it('accepts is: and has: values in any letter case', () => {
      expect(parseSearch('IS:READ')).toEqual([{ negated: false, field: 'read', read: true }])
      expect(parseSearch('has:ATTACHMENT')).toEqual([{ negated: false, field: 'attachment' }])
    })
  })

  describe('sizes', () => {
    it('reads a size without a unit as bytes', () => {
      expect(parseSearch('larger:100')).toEqual([{ negated: false, field: 'larger', bytes: 100 }])
    })

    it('reads an explicit b unit as bytes', () => {
      expect(parseSearch('smaller:10b')).toEqual([{ negated: false, field: 'smaller', bytes: 10 }])
    })

    it('converts kb to 1024 bytes', () => {
      expect(parseSearch('larger:100kb')).toEqual([
        { negated: false, field: 'larger', bytes: 100 * 1024 },
      ])
    })

    it('converts mb to 1024 * 1024 bytes', () => {
      expect(parseSearch('smaller:1mb')).toEqual([
        { negated: false, field: 'smaller', bytes: 1024 * 1024 },
      ])
    })

    it('accepts size units in any letter case', () => {
      expect(parseSearch('smaller:1MB')).toEqual([
        { negated: false, field: 'smaller', bytes: 1024 * 1024 },
      ])
    })

    it('treats a fractional size as plain text', () => {
      expect(parseSearch('larger:1.5kb')).toEqual([
        { negated: false, field: 'any', text: 'larger:1.5kb' },
      ])
    })

    it('treats a non-numeric size as plain text', () => {
      expect(parseSearch('larger:huge')).toEqual([
        { negated: false, field: 'any', text: 'larger:huge' },
      ])
    })
  })

  describe('dates', () => {
    it('reads before: as the start of that day in UTC', () => {
      expect(parseSearch('before:2026-01-31')).toEqual([
        { negated: false, field: 'before', time: JAN_31_START },
      ])
    })

    it('reads after: as the start of that day in UTC', () => {
      expect(parseSearch('after:2026-01-31')).toEqual([
        { negated: false, field: 'after', time: JAN_31_START },
      ])
    })

    it('treats a date that does not exist as plain text', () => {
      expect(parseSearch('before:2026-02-30')).toEqual([
        { negated: false, field: 'any', text: 'before:2026-02-30' },
      ])
    })

    it('treats a date that is not YYYY-MM-DD as plain text', () => {
      expect(parseSearch('after:2026-1-5')).toEqual([
        { negated: false, field: 'any', text: 'after:2026-1-5' },
      ])
    })
  })

  describe('plain text fallbacks', () => {
    it('treats an unknown operator as plain text', () => {
      expect(parseSearch('https://example.com')).toEqual([
        { negated: false, field: 'any', text: 'https://example.com' },
      ])
    })

    it('treats an operator with an empty value as plain text', () => {
      expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
    })
  })
})

describe('matchesSearch', () => {
  describe('empty search', () => {
    it('matches every email when there are no terms', () => {
      expect(matchesSearch(makeEmail(), [])).toBe(true)
    })

    it('matches every email when the search is blank', () => {
      expect(matchesSearch(makeEmail(), parseSearch('   '))).toBe(true)
    })
  })

  describe('plain text fields', () => {
    it('matches text in the subject', () => {
      const email = makeEmail({ subject: 'Welcome aboard' })
      expect(matchesSearch(email, parseSearch('welcome'))).toBe(true)
    })

    it('matches text in the From address', () => {
      const email = makeEmail({ from: [alice] })
      expect(matchesSearch(email, parseSearch('alice@example'))).toBe(true)
    })

    it('matches text in the From display name', () => {
      const email = makeEmail({ from: [{ address: 'sender@example.com', name: 'Carol Writer' }] })
      expect(matchesSearch(email, parseSearch('writer'))).toBe(true)
    })

    it('matches text in the To addresses', () => {
      const email = makeEmail({ to: [bob] })
      expect(matchesSearch(email, parseSearch('bob@example'))).toBe(true)
    })

    it('matches text in the Cc addresses', () => {
      const email = makeEmail({ cc: [{ address: 'dave@example.com' }] })
      expect(matchesSearch(email, parseSearch('dave'))).toBe(true)
    })

    it('matches text in the plain text body', () => {
      const email = makeEmail({ text: 'Click to unsubscribe' })
      expect(matchesSearch(email, parseSearch('unsubscribe'))).toBe(true)
    })

    it('does not match text that is only in the HTML body', () => {
      const email = makeEmail({ html: '<p>unsubscribe</p>' })
      expect(matchesSearch(email, parseSearch('unsubscribe'))).toBe(false)
    })

    it('does not match text that is only in the BCC list', () => {
      const email = makeEmail({ bcc: [{ address: 'secret@example.com' }] })
      expect(matchesSearch(email, parseSearch('secret'))).toBe(false)
    })

    it('does not match text that is only in the raw headers', () => {
      const email = makeEmail({ headers: { 'x-campaign': 'springlaunch' } })
      expect(matchesSearch(email, parseSearch('springlaunch'))).toBe(false)
    })

    it('matches a substring anywhere in the field', () => {
      const email = makeEmail({ subject: 'Welcome aboard' })
      expect(matchesSearch(email, parseSearch('come ab'))).toBe(true)
    })

    it('ignores letter case for text terms', () => {
      const email = makeEmail({ subject: 'Welcome aboard' })
      expect(matchesSearch(email, parseSearch('WELCOME'))).toBe(true)
    })

    it('treats a lone dash as text to find', () => {
      expect(matchesSearch(makeEmail({ subject: 'pre-release' }), parseSearch('-'))).toBe(true)
      expect(matchesSearch(makeEmail({ subject: 'release' }), parseSearch('-'))).toBe(false)
    })

    it('treats an unknown operator as literal text', () => {
      const email = makeEmail({ text: 'See https://example.com for details' })
      expect(matchesSearch(email, parseSearch('https://example.com'))).toBe(true)
    })

    it('treats an invalid date as literal text', () => {
      const email = makeEmail({ text: 'Expires before:2026-02-30' })
      expect(matchesSearch(email, parseSearch('before:2026-02-30'))).toBe(true)
    })
  })

  describe('quoted phrases', () => {
    it('matches a phrase with its words in order, ignoring case', () => {
      const email = makeEmail({ subject: 'Your PASSWORD RESET link' })
      expect(matchesSearch(email, parseSearch('"password reset"'))).toBe(true)
    })

    it('does not match the same words in a different order', () => {
      const email = makeEmail({ subject: 'reset your password' })
      expect(matchesSearch(email, parseSearch('"password reset"'))).toBe(false)
    })
  })

  describe('operator fields', () => {
    it('from: matches the From address', () => {
      const email = makeEmail({ from: [alice] })
      expect(matchesSearch(email, parseSearch('from:alice'))).toBe(true)
    })

    it('from: matches the From display name', () => {
      const email = makeEmail({ from: [{ address: 'sender@example.com', name: 'Alice Smith' }] })
      expect(matchesSearch(email, parseSearch('from:smith'))).toBe(true)
    })

    it('from: does not match an address that is only in To', () => {
      const email = makeEmail({ from: [bob], to: [alice] })
      expect(matchesSearch(email, parseSearch('from:alice'))).toBe(false)
    })

    it('to: matches a To display name', () => {
      const email = makeEmail({ to: [bob] })
      expect(matchesSearch(email, parseSearch('to:jones'))).toBe(true)
    })

    it('to: matches a Cc address', () => {
      const email = makeEmail({ cc: [bob] })
      expect(matchesSearch(email, parseSearch('to:bob'))).toBe(true)
    })

    it('to: does not match an address that is only in From', () => {
      const email = makeEmail({ from: [bob] })
      expect(matchesSearch(email, parseSearch('to:bob'))).toBe(false)
    })

    it('subject: matches the subject', () => {
      const email = makeEmail({ subject: 'Your invoice' })
      expect(matchesSearch(email, parseSearch('subject:invoice'))).toBe(true)
    })

    it('subject: does not match text that is only in the body', () => {
      const email = makeEmail({ text: 'Your invoice is attached' })
      expect(matchesSearch(email, parseSearch('subject:invoice'))).toBe(false)
    })

    it('body: matches the plain text body', () => {
      const email = makeEmail({ text: 'Click to unsubscribe' })
      expect(matchesSearch(email, parseSearch('body:unsubscribe'))).toBe(true)
    })

    it('body: does not match text that is only in the subject', () => {
      const email = makeEmail({ subject: 'Unsubscribe now' })
      expect(matchesSearch(email, parseSearch('body:unsubscribe'))).toBe(false)
    })
  })

  describe('read state', () => {
    it('is:read matches a read email', () => {
      expect(matchesSearch(makeEmail({ read: true }), parseSearch('is:read'))).toBe(true)
    })

    it('is:read does not match an unread email', () => {
      expect(matchesSearch(makeEmail({ read: false }), parseSearch('is:read'))).toBe(false)
    })

    it('is:unread matches an unread email', () => {
      expect(matchesSearch(makeEmail({ read: false }), parseSearch('is:unread'))).toBe(true)
    })

    it('is:unread does not match a read email', () => {
      expect(matchesSearch(makeEmail({ read: true }), parseSearch('is:unread'))).toBe(false)
    })
  })

  describe('attachments', () => {
    it('has:attachment matches an email with at least one attachment', () => {
      const email = makeEmail({ attachments: [pdf] })
      expect(matchesSearch(email, parseSearch('has:attachment'))).toBe(true)
    })

    it('has:attachment does not match an email without attachments', () => {
      expect(matchesSearch(makeEmail({ attachments: [] }), parseSearch('has:attachment'))).toBe(
        false
      )
    })
  })

  describe('size boundaries', () => {
    it('larger: matches an email one byte above the size', () => {
      const email = makeEmail({ size: 100 * 1024 + 1 })
      expect(matchesSearch(email, parseSearch('larger:100kb'))).toBe(true)
    })

    it('larger: does not match an email exactly at the size', () => {
      const email = makeEmail({ size: 100 * 1024 })
      expect(matchesSearch(email, parseSearch('larger:100kb'))).toBe(false)
    })

    it('smaller: matches an email one byte below the size', () => {
      const email = makeEmail({ size: 1024 * 1024 - 1 })
      expect(matchesSearch(email, parseSearch('smaller:1mb'))).toBe(true)
    })

    it('smaller: does not match an email exactly at the size', () => {
      const email = makeEmail({ size: 1024 * 1024 })
      expect(matchesSearch(email, parseSearch('smaller:1mb'))).toBe(false)
    })
  })

  describe('date boundaries', () => {
    it('before: matches an email received just before the start of the day', () => {
      const email = makeEmail({ time: new Date(JAN_31_START - 1) })
      expect(matchesSearch(email, parseSearch('before:2026-01-31'))).toBe(true)
    })

    it('before: does not match an email received at the start of the day', () => {
      const email = makeEmail({ time: new Date(JAN_31_START) })
      expect(matchesSearch(email, parseSearch('before:2026-01-31'))).toBe(false)
    })

    it('after: matches an email received at the start of the day', () => {
      const email = makeEmail({ time: new Date(JAN_31_START) })
      expect(matchesSearch(email, parseSearch('after:2026-01-31'))).toBe(true)
    })

    it('after: does not match an email received just before the start of the day', () => {
      const email = makeEmail({ time: new Date(JAN_31_START - 1) })
      expect(matchesSearch(email, parseSearch('after:2026-01-31'))).toBe(false)
    })
  })

  describe('negation', () => {
    it('-from: rejects an email from the negated address', () => {
      const email = makeEmail({ from: [alice] })
      expect(matchesSearch(email, parseSearch('-from:alice'))).toBe(false)
    })

    it('-from: accepts an email from someone else', () => {
      const email = makeEmail({ from: [bob] })
      expect(matchesSearch(email, parseSearch('-from:alice'))).toBe(true)
    })

    it('-"password reset" rejects an email whose subject has the phrase', () => {
      const email = makeEmail({ subject: 'Password reset' })
      expect(matchesSearch(email, parseSearch('-"password reset"'))).toBe(false)
    })

    it('-is:read accepts an unread email', () => {
      expect(matchesSearch(makeEmail({ read: false }), parseSearch('-is:read'))).toBe(true)
    })

    it('-has:attachment rejects an email with an attachment', () => {
      const email = makeEmail({ attachments: [pdf] })
      expect(matchesSearch(email, parseSearch('-has:attachment'))).toBe(false)
    })

    it('-welcome rejects an email that contains the word', () => {
      const email = makeEmail({ subject: 'Welcome' })
      expect(matchesSearch(email, parseSearch('-welcome'))).toBe(false)
    })
  })

  describe('combined terms', () => {
    it('requires every term to match', () => {
      const email = makeEmail({ from: [alice], subject: 'Your invoice' })
      expect(matchesSearch(email, parseSearch('from:alice invoice'))).toBe(true)
    })

    it('rejects an email when only one of two terms matches', () => {
      const email = makeEmail({ from: [bob], subject: 'Your invoice' })
      expect(matchesSearch(email, parseSearch('from:alice invoice'))).toBe(false)
    })

    it('rejects an email when the other term matches but the first does not', () => {
      const email = makeEmail({ from: [alice], subject: 'Your receipt' })
      expect(matchesSearch(email, parseSearch('from:alice invoice'))).toBe(false)
    })

    it('combines a negated operator with a positive operator', () => {
      const unreadFromAlice = makeEmail({ from: [alice], read: false })
      const readFromAlice = makeEmail({ from: [alice], read: true })
      const terms = parseSearch('from:alice -is:read')
      expect(matchesSearch(unreadFromAlice, terms)).toBe(true)
      expect(matchesSearch(readFromAlice, terms)).toBe(false)
    })

    it('combines a size operator with a date operator', () => {
      const terms = parseSearch('larger:1kb after:2026-01-31')
      const late = makeEmail({ size: 2048, time: new Date(JAN_31_START) })
      const early = makeEmail({ size: 2048, time: new Date(JAN_31_START - 1) })
      const small = makeEmail({ size: 512, time: new Date(JAN_31_START) })
      expect(matchesSearch(late, terms)).toBe(true)
      expect(matchesSearch(early, terms)).toBe(false)
      expect(matchesSearch(small, terms)).toBe(false)
    })

    it('combines a quoted phrase with an operator', () => {
      const terms = parseSearch('subject:"password reset" -from:alice')
      const fromBob = makeEmail({ from: [bob], subject: 'Password Reset' })
      const fromAlice = makeEmail({ from: [alice], subject: 'Password Reset' })
      expect(matchesSearch(fromBob, terms)).toBe(true)
      expect(matchesSearch(fromAlice, terms)).toBe(false)
    })
  })
})
