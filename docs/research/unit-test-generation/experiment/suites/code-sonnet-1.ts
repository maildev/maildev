import { describe, it, expect } from 'vitest'
import { parseSearch, matchesSearch } from '../utils/search.js'
import type { SearchTerm } from '../utils/search.js'
import type { Email } from '../types/index.js'

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abcd1234',
    time: new Date('2026-01-15T12:00:00.000Z'),
    read: false,
    subject: 'Greetings',
    source: '/tmp/abcd1234.eml',
    size: 1000,
    sizeHuman: '1 KB',
    from: [{ address: 'zed@sender.test' }],
    to: [{ address: 'yan@recipient.test' }],
    headers: {},
    attachments: [],
    envelope: { from: { address: 'zed@sender.test' }, to: [{ address: 'yan@recipient.test' }] },
    ...overrides,
  }
}

function match(email: Email, search: string): boolean {
  return matchesSearch(email, parseSearch(search))
}

const attachment = {
  filename: 'a.txt',
  generatedFileName: 'abc',
  contentType: 'text/plain',
  contentDisposition: 'attachment' as const,
}

describe('parseSearch', () => {
  it('should return no terms for an empty search', () => {
    expect(parseSearch('')).toEqual([])
  })

  it('should return no terms for a whitespace-only search', () => {
    expect(parseSearch('   \t  ')).toEqual([])
  })

  it('should parse a bare word as plain text', () => {
    expect(parseSearch('welcome')).toEqual([{ negated: false, field: 'any', text: 'welcome' }])
  })

  it('should split terms on whitespace', () => {
    expect(parseSearch('one  two')).toEqual([
      { negated: false, field: 'any', text: 'one' },
      { negated: false, field: 'any', text: 'two' },
    ])
  })

  it('should parse the text operators', () => {
    expect(parseSearch('from:alice to:bob subject:invoice body:unsubscribe')).toEqual([
      { negated: false, field: 'from', text: 'alice' },
      { negated: false, field: 'to', text: 'bob' },
      { negated: false, field: 'subject', text: 'invoice' },
      { negated: false, field: 'body', text: 'unsubscribe' },
    ])
  })

  it('should treat operator names as case-insensitive', () => {
    expect(parseSearch('FROM:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('should keep the case of the operator value', () => {
    expect(parseSearch('subject:Invoice')).toEqual([
      { negated: false, field: 'subject', text: 'Invoice' },
    ])
  })

  it('should parse is:read and is:unread', () => {
    expect(parseSearch('is:read is:unread')).toEqual([
      { negated: false, field: 'read', read: true },
      { negated: false, field: 'read', read: false },
    ])
  })

  it('should treat is: values as case-insensitive', () => {
    expect(parseSearch('IS:UNREAD')).toEqual([{ negated: false, field: 'read', read: false }])
  })

  it('should treat an unknown is: value as plain text', () => {
    expect(parseSearch('is:starred')).toEqual([
      { negated: false, field: 'any', text: 'is:starred' },
    ])
  })

  it('should parse has:attachment case-insensitively', () => {
    expect(parseSearch('has:attachment HAS:Attachment')).toEqual([
      { negated: false, field: 'attachment' },
      { negated: false, field: 'attachment' },
    ])
  })

  it('should treat an unknown has: value as plain text', () => {
    expect(parseSearch('has:image')).toEqual([{ negated: false, field: 'any', text: 'has:image' }])
  })

  it('should read a size without a unit as bytes', () => {
    expect(parseSearch('larger:500')).toEqual([{ negated: false, field: 'larger', bytes: 500 }])
  })

  it('should read the b unit as bytes', () => {
    expect(parseSearch('smaller:500b')).toEqual([{ negated: false, field: 'smaller', bytes: 500 }])
  })

  it('should read 1 kb as 1024 bytes', () => {
    expect(parseSearch('larger:100kb')).toEqual([
      { negated: false, field: 'larger', bytes: 102400 },
    ])
  })

  it('should read 1 mb as 1024 kb', () => {
    expect(parseSearch('smaller:1mb')).toEqual([
      { negated: false, field: 'smaller', bytes: 1048576 },
    ])
  })

  it('should treat size units as case-insensitive', () => {
    expect(parseSearch('larger:2KB')).toEqual([{ negated: false, field: 'larger', bytes: 2048 }])
  })

  it('should treat a non-numeric size as plain text', () => {
    expect(parseSearch('larger:huge')).toEqual([
      { negated: false, field: 'any', text: 'larger:huge' },
    ])
  })

  it('should treat a fractional size as plain text', () => {
    expect(parseSearch('larger:1.5kb')).toEqual([
      { negated: false, field: 'any', text: 'larger:1.5kb' },
    ])
  })

  it('should treat a size with an unknown unit as plain text', () => {
    expect(parseSearch('larger:5gb')).toEqual([
      { negated: false, field: 'any', text: 'larger:5gb' },
    ])
  })

  it('should parse dates as the start of the day in UTC', () => {
    expect(parseSearch('before:2026-01-31 after:2026-01-31')).toEqual([
      { negated: false, field: 'before', time: Date.UTC(2026, 0, 31) },
      { negated: false, field: 'after', time: Date.UTC(2026, 0, 31) },
    ])
  })

  it('should treat a calendar-invalid date as plain text', () => {
    expect(parseSearch('before:2026-02-30')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-02-30' },
    ])
  })

  it('should treat a date in the wrong format as plain text', () => {
    expect(parseSearch('after:31-01-2026')).toEqual([
      { negated: false, field: 'any', text: 'after:31-01-2026' },
    ])
  })

  it('should treat a term with an unknown operator as plain text', () => {
    expect(parseSearch('https://example.com')).toEqual([
      { negated: false, field: 'any', text: 'https://example.com' },
    ])
  })

  it('should treat an operator with an empty value as plain text', () => {
    expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
  })

  it('should keep whitespace together inside double quotes', () => {
    expect(parseSearch('"password reset"')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
    ])
  })

  it('should keep whitespace together in a quoted operator value', () => {
    expect(parseSearch('subject:"password reset"')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('should extend an unclosed quote to the end of the search', () => {
    expect(parseSearch('"password reset now')).toEqual([
      { negated: false, field: 'any', text: 'password reset now' },
    ])
  })

  it('should extend an unclosed quote of an operator value to the end of the search', () => {
    expect(parseSearch('subject:"password reset')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('should parse terms that follow a closed quote', () => {
    expect(parseSearch('"password reset" invoice')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
      { negated: false, field: 'any', text: 'invoice' },
    ])
  })

  it('should treat a quoted operator as literal text', () => {
    expect(parseSearch('"from:alice"')).toEqual([
      { negated: false, field: 'any', text: 'from:alice' },
    ])
  })

  it('should negate a plain word with a leading minus', () => {
    expect(parseSearch('-spam')).toEqual([{ negated: true, field: 'any', text: 'spam' }])
  })

  it('should negate an operator term', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('should negate a quoted phrase', () => {
    expect(parseSearch('-"password reset"')).toEqual([
      { negated: true, field: 'any', text: 'password reset' },
    ])
  })

  it('should negate is:read', () => {
    expect(parseSearch('-is:read')).toEqual([{ negated: true, field: 'read', read: true }])
  })

  it('should negate a size term', () => {
    expect(parseSearch('-larger:1kb')).toEqual([{ negated: true, field: 'larger', bytes: 1024 }])
  })

  it('should treat a lone minus as plain text', () => {
    expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
  })

  it('should not negate a term whose minus is inside a word', () => {
    expect(parseSearch('well-known')).toEqual([
      { negated: false, field: 'any', text: 'well-known' },
    ])
  })

  it('should not throw on unbalanced or odd input', () => {
    expect(() => parseSearch('"""  :::  -"  from:"')).not.toThrow()
  })
})

describe('matchesSearch', () => {
  describe('with no terms', () => {
    it('should match every email', () => {
      expect(matchesSearch(makeEmail(), [])).toBe(true)
    })

    it('should match every email for a blank search', () => {
      expect(match(makeEmail(), '  ')).toBe(true)
    })
  })

  describe('plain text', () => {
    it('should match the subject', () => {
      expect(match(makeEmail({ subject: 'Welcome aboard' }), 'welcome')).toBe(true)
    })

    it('should match the From address', () => {
      expect(match(makeEmail({ from: [{ address: 'alice@sender.test' }] }), 'alice')).toBe(true)
    })

    it('should match the From display name', () => {
      expect(
        match(makeEmail({ from: [{ address: 'x@sender.test', name: 'Alice Smith' }] }), 'smith')
      ).toBe(true)
    })

    it('should match the To address', () => {
      expect(match(makeEmail({ to: [{ address: 'bob@recipient.test' }] }), 'bob')).toBe(true)
    })

    it('should match the Cc address', () => {
      expect(match(makeEmail({ cc: [{ address: 'carol@copy.test' }] }), 'carol')).toBe(true)
    })

    it('should match the plain text body', () => {
      expect(match(makeEmail({ text: 'Click to unsubscribe' }), 'unsubscribe')).toBe(true)
    })

    it('should match case-insensitively', () => {
      expect(match(makeEmail({ subject: 'Welcome Aboard' }), 'WELCOME')).toBe(true)
    })

    it('should match anywhere in the field', () => {
      expect(match(makeEmail({ subject: 'Re: invoice 42' }), 'voice')).toBe(true)
    })

    it('should not match when no field contains the text', () => {
      expect(match(makeEmail({ subject: 'Greetings', text: 'Hello there' }), 'invoice')).toBe(false)
    })

    it('should match a quoted phrase only as a whole', () => {
      const email = makeEmail({ subject: 'password was reset' })
      expect(match(email, '"password reset"')).toBe(false)
      expect(match(makeEmail({ subject: 'a password reset link' }), '"password reset"')).toBe(true)
    })

    it('should look for the literal text of a quoted operator', () => {
      expect(match(makeEmail({ from: [{ address: 'alice@sender.test' }] }), '"from:alice"')).toBe(
        false
      )
      expect(match(makeEmail({ subject: 'see from:alice here' }), '"from:alice"')).toBe(true)
    })

    it('should look for the literal text of an unknown operator', () => {
      expect(
        match(makeEmail({ text: 'visit https://example.com today' }), 'https://example.com')
      ).toBe(true)
    })

    it('should look for the literal text of an invalid size', () => {
      expect(match(makeEmail({ subject: 'larger:huge' }), 'larger:huge')).toBe(true)
      expect(match(makeEmail({ size: 5000 }), 'larger:huge')).toBe(false)
    })

    it('should look for the literal text of an invalid date', () => {
      expect(match(makeEmail({ subject: 'before:2026-02-30' }), 'before:2026-02-30')).toBe(true)
      expect(match(makeEmail(), 'before:2026-02-30')).toBe(false)
    })
  })

  describe('from:', () => {
    it('should match the address of a From entry', () => {
      expect(match(makeEmail({ from: [{ address: 'alice@sender.test' }] }), 'from:alice')).toBe(
        true
      )
    })

    it('should match the display name of a From entry', () => {
      expect(
        match(makeEmail({ from: [{ address: 'x@sender.test', name: 'Alice' }] }), 'from:ALICE')
      ).toBe(true)
    })

    it('should not match a recipient', () => {
      const email = makeEmail({ to: [{ address: 'alice@recipient.test' }] })
      expect(match(email, 'from:alice')).toBe(false)
    })

    it('should not match the subject', () => {
      expect(match(makeEmail({ subject: 'alice' }), 'from:alice')).toBe(false)
    })
  })

  describe('to:', () => {
    it('should match the address of a To entry', () => {
      expect(match(makeEmail({ to: [{ address: 'bob@recipient.test' }] }), 'to:bob')).toBe(true)
    })

    it('should match the display name of a To entry', () => {
      expect(
        match(makeEmail({ to: [{ address: 'x@recipient.test', name: 'Bob' }] }), 'to:bob')
      ).toBe(true)
    })

    it('should match a Cc entry', () => {
      expect(match(makeEmail({ cc: [{ address: 'carol@copy.test' }] }), 'to:carol')).toBe(true)
    })

    it('should match the display name of a Cc entry', () => {
      expect(
        match(makeEmail({ cc: [{ address: 'x@copy.test', name: 'Carol' }] }), 'to:carol')
      ).toBe(true)
    })

    it('should not match a sender', () => {
      expect(match(makeEmail({ from: [{ address: 'bob@sender.test' }] }), 'to:bob')).toBe(false)
    })
  })

  describe('subject:', () => {
    it('should match the subject case-insensitively', () => {
      expect(match(makeEmail({ subject: 'Your Invoice' }), 'subject:invoice')).toBe(true)
    })

    it('should not match the body', () => {
      expect(match(makeEmail({ text: 'invoice attached' }), 'subject:invoice')).toBe(false)
    })

    it('should match a quoted phrase with whitespace', () => {
      expect(
        match(makeEmail({ subject: 'Password reset request' }), 'subject:"password reset"')
      ).toBe(true)
    })
  })

  describe('body:', () => {
    it('should match the plain text body case-insensitively', () => {
      expect(match(makeEmail({ text: 'Click to Unsubscribe' }), 'body:unsubscribe')).toBe(true)
    })

    it('should not match the subject', () => {
      expect(match(makeEmail({ subject: 'unsubscribe' }), 'body:unsubscribe')).toBe(false)
    })

    it('should not match an email without a body', () => {
      expect(match(makeEmail(), 'body:unsubscribe')).toBe(false)
    })
  })

  describe('is:', () => {
    it('should match is:read for a read email only', () => {
      expect(match(makeEmail({ read: true }), 'is:read')).toBe(true)
      expect(match(makeEmail({ read: false }), 'is:read')).toBe(false)
    })

    it('should match is:unread for an unread email only', () => {
      expect(match(makeEmail({ read: false }), 'is:unread')).toBe(true)
      expect(match(makeEmail({ read: true }), 'is:unread')).toBe(false)
    })
  })

  describe('has:attachment', () => {
    it('should match an email with an attachment', () => {
      expect(match(makeEmail({ attachments: [attachment] }), 'has:attachment')).toBe(true)
    })

    it('should not match an email without attachments', () => {
      expect(match(makeEmail(), 'has:attachment')).toBe(false)
    })
  })

  describe('larger: and smaller:', () => {
    it('should match larger: only when strictly larger', () => {
      expect(match(makeEmail({ size: 101 }), 'larger:100')).toBe(true)
      expect(match(makeEmail({ size: 100 }), 'larger:100')).toBe(false)
      expect(match(makeEmail({ size: 99 }), 'larger:100')).toBe(false)
    })

    it('should match smaller: only when strictly smaller', () => {
      expect(match(makeEmail({ size: 99 }), 'smaller:100')).toBe(true)
      expect(match(makeEmail({ size: 100 }), 'smaller:100')).toBe(false)
      expect(match(makeEmail({ size: 101 }), 'smaller:100')).toBe(false)
    })

    it('should compare kb sizes in units of 1024 bytes', () => {
      expect(match(makeEmail({ size: 1025 }), 'larger:1kb')).toBe(true)
      expect(match(makeEmail({ size: 1024 }), 'larger:1kb')).toBe(false)
    })

    it('should compare mb sizes in units of 1024 kb', () => {
      expect(match(makeEmail({ size: 1048576 }), 'larger:1mb')).toBe(false)
      expect(match(makeEmail({ size: 1048577 }), 'larger:1mb')).toBe(true)
      expect(match(makeEmail({ size: 1048576 }), 'smaller:1mb')).toBe(false)
      expect(match(makeEmail({ size: 1048575 }), 'smaller:1mb')).toBe(true)
    })

    it('should match an empty email against smaller:1', () => {
      expect(match(makeEmail({ size: 0 }), 'smaller:1')).toBe(true)
    })
  })

  describe('before: and after:', () => {
    it('should match before: for an email received earlier than the day', () => {
      const email = makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') })
      expect(match(email, 'before:2026-01-31')).toBe(true)
    })

    it('should not match before: for an email received at the start of the day', () => {
      const email = makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') })
      expect(match(email, 'before:2026-01-31')).toBe(false)
    })

    it('should not match before: for an email received later on that day', () => {
      const email = makeEmail({ time: new Date('2026-01-31T12:00:00.000Z') })
      expect(match(email, 'before:2026-01-31')).toBe(false)
    })

    it('should match after: for an email received at the start of the day', () => {
      const email = makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') })
      expect(match(email, 'after:2026-01-31')).toBe(true)
    })

    it('should match after: for an email received later on that day', () => {
      const email = makeEmail({ time: new Date('2026-01-31T18:30:00.000Z') })
      expect(match(email, 'after:2026-01-31')).toBe(true)
    })

    it('should not match after: for an email received just before the day', () => {
      const email = makeEmail({ time: new Date('2026-01-30T23:59:59.999Z') })
      expect(match(email, 'after:2026-01-31')).toBe(false)
    })
  })

  describe('negation', () => {
    it('should invert a text operator', () => {
      const email = makeEmail({ from: [{ address: 'alice@sender.test' }] })
      expect(match(email, '-from:alice')).toBe(false)
      expect(match(email, '-from:bob')).toBe(true)
    })

    it('should invert plain text', () => {
      expect(match(makeEmail({ subject: 'spam offer' }), '-spam')).toBe(false)
      expect(match(makeEmail({ subject: 'hello' }), '-spam')).toBe(true)
    })

    it('should invert a quoted phrase', () => {
      expect(match(makeEmail({ subject: 'password reset' }), '-"password reset"')).toBe(false)
      expect(match(makeEmail({ subject: 'password' }), '-"password reset"')).toBe(true)
    })

    it('should invert is:read', () => {
      expect(match(makeEmail({ read: true }), '-is:read')).toBe(false)
      expect(match(makeEmail({ read: false }), '-is:read')).toBe(true)
    })

    it('should invert has:attachment', () => {
      expect(match(makeEmail({ attachments: [attachment] }), '-has:attachment')).toBe(false)
      expect(match(makeEmail(), '-has:attachment')).toBe(true)
    })

    it('should invert a size comparison including the boundary', () => {
      expect(match(makeEmail({ size: 100 }), '-larger:100')).toBe(true)
      expect(match(makeEmail({ size: 101 }), '-larger:100')).toBe(false)
    })

    it('should invert a date comparison', () => {
      const email = makeEmail({ time: new Date('2026-01-31T00:00:00.000Z') })
      expect(match(email, '-before:2026-01-31')).toBe(true)
      expect(match(email, '-after:2026-01-31')).toBe(false)
    })

    it('should match a lone minus as literal text', () => {
      expect(match(makeEmail({ subject: 'a - b' }), '-')).toBe(true)
      expect(match(makeEmail({ subject: 'a b', text: 'c' }), '-')).toBe(false)
    })
  })

  describe('combined terms', () => {
    it('should require every term to match', () => {
      const email = makeEmail({ subject: 'Invoice', from: [{ address: 'alice@sender.test' }] })
      expect(match(email, 'subject:invoice from:alice')).toBe(true)
      expect(match(email, 'subject:invoice from:bob')).toBe(false)
    })

    it('should combine a positive and a negated term', () => {
      const email = makeEmail({ subject: 'Invoice', read: true })
      expect(match(email, 'invoice -is:read')).toBe(false)
      expect(match(makeEmail({ subject: 'Invoice', read: false }), 'invoice -is:read')).toBe(true)
    })

    it('should combine a size range', () => {
      expect(match(makeEmail({ size: 500 }), 'larger:100 smaller:1kb')).toBe(true)
      expect(match(makeEmail({ size: 2000 }), 'larger:100 smaller:1kb')).toBe(false)
    })

    it('should combine a date range', () => {
      const search = 'after:2026-01-10 before:2026-01-20'
      expect(match(makeEmail({ time: new Date('2026-01-15T12:00:00.000Z') }), search)).toBe(true)
      expect(match(makeEmail({ time: new Date('2026-01-25T12:00:00.000Z') }), search)).toBe(false)
    })

    it('should accept hand-built terms', () => {
      const terms: SearchTerm[] = [
        { negated: false, field: 'larger', bytes: 10 },
        { negated: true, field: 'attachment' },
      ]
      expect(matchesSearch(makeEmail({ size: 11 }), terms)).toBe(true)
      expect(matchesSearch(makeEmail({ size: 11, attachments: [attachment] }), terms)).toBe(false)
    })
  })
})
