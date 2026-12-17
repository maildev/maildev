import { describe, it, expect } from 'vitest'
import { matchesSearch, parseSearch } from '../utils/search.js'
import type { Attachment, Email } from '../types/index.js'

function makeEmail(overrides: Partial<Email> = {}): Email {
  return {
    id: 'abc12345',
    time: new Date(Date.UTC(2026, 0, 15, 12, 0, 0)),
    read: false,
    subject: '',
    source: '/tmp/abc12345.eml',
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

function makeAttachment(): Attachment {
  return {
    filename: 'file.txt',
    generatedFileName: 'hash.txt',
    contentType: 'text/plain',
    contentDisposition: 'attachment',
  }
}

function matches(email: Email, search: string): boolean {
  return matchesSearch(email, parseSearch(search))
}

const DAY = Date.UTC(2026, 0, 31)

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
    expect(parseSearch('  welcome   back ')).toEqual([
      { negated: false, field: 'any', text: 'welcome' },
      { negated: false, field: 'any', text: 'back' },
    ])
  })

  it('should parse the from operator', () => {
    expect(parseSearch('from:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('should parse the to operator', () => {
    expect(parseSearch('to:bob')).toEqual([{ negated: false, field: 'to', text: 'bob' }])
  })

  it('should parse the subject operator', () => {
    expect(parseSearch('subject:invoice')).toEqual([
      { negated: false, field: 'subject', text: 'invoice' },
    ])
  })

  it('should parse the body operator', () => {
    expect(parseSearch('body:unsubscribe')).toEqual([
      { negated: false, field: 'body', text: 'unsubscribe' },
    ])
  })

  it('should treat operator names as case-insensitive', () => {
    expect(parseSearch('FROM:alice')).toEqual([{ negated: false, field: 'from', text: 'alice' }])
  })

  it('should parse is:read and is:unread', () => {
    expect(parseSearch('is:read is:unread')).toEqual([
      { negated: false, field: 'read', read: true },
      { negated: false, field: 'read', read: false },
    ])
  })

  it('should treat is: values as case-insensitive', () => {
    expect(parseSearch('IS:Read')).toEqual([{ negated: false, field: 'read', read: true }])
  })

  it('should parse has:attachment case-insensitively', () => {
    expect(parseSearch('has:attachment HAS:Attachment')).toEqual([
      { negated: false, field: 'attachment' },
      { negated: false, field: 'attachment' },
    ])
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
    expect(parseSearch('larger:2KB smaller:1Mb')).toEqual([
      { negated: false, field: 'larger', bytes: 2048 },
      { negated: false, field: 'smaller', bytes: 1048576 },
    ])
  })

  it('should parse before and after as the start of a UTC day', () => {
    expect(parseSearch('before:2026-01-31 after:2026-01-31')).toEqual([
      { negated: false, field: 'before', time: DAY },
      { negated: false, field: 'after', time: DAY },
    ])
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

  it('should extend a missing closing quote to the end of the search', () => {
    expect(parseSearch('"password reset now')).toEqual([
      { negated: false, field: 'any', text: 'password reset now' },
    ])
  })

  it('should extend a missing closing quote in an operator value to the end', () => {
    expect(parseSearch('subject:"password reset')).toEqual([
      { negated: false, field: 'subject', text: 'password reset' },
    ])
  })

  it('should keep terms after a closed quote separate', () => {
    expect(parseSearch('"password reset" welcome')).toEqual([
      { negated: false, field: 'any', text: 'password reset' },
      { negated: false, field: 'any', text: 'welcome' },
    ])
  })

  it('should treat a term starting with a quote as plain text even if it looks like an operator', () => {
    expect(parseSearch('"from:alice"')).toEqual([
      { negated: false, field: 'any', text: 'from:alice' },
    ])
  })

  it('should negate an operator term with a leading dash', () => {
    expect(parseSearch('-from:alice')).toEqual([{ negated: true, field: 'from', text: 'alice' }])
  })

  it('should negate a quoted phrase with a leading dash', () => {
    expect(parseSearch('-"password reset"')).toEqual([
      { negated: true, field: 'any', text: 'password reset' },
    ])
  })

  it('should negate is:read with a leading dash', () => {
    expect(parseSearch('-is:read')).toEqual([{ negated: true, field: 'read', read: true }])
  })

  it('should negate a plain word with a leading dash', () => {
    expect(parseSearch('-spam')).toEqual([{ negated: true, field: 'any', text: 'spam' }])
  })

  it('should treat a lone dash as plain text', () => {
    expect(parseSearch('-')).toEqual([{ negated: false, field: 'any', text: '-' }])
  })

  it('should treat a URL as plain text', () => {
    expect(parseSearch('https://example.com')).toEqual([
      { negated: false, field: 'any', text: 'https://example.com' },
    ])
  })

  it('should treat an unknown operator as plain text', () => {
    expect(parseSearch('color:red')).toEqual([{ negated: false, field: 'any', text: 'color:red' }])
  })

  it('should treat an operator with an empty value as plain text', () => {
    expect(parseSearch('from:')).toEqual([{ negated: false, field: 'any', text: 'from:' }])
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

  it('should treat an unknown size unit as plain text', () => {
    expect(parseSearch('smaller:5gb')).toEqual([
      { negated: false, field: 'any', text: 'smaller:5gb' },
    ])
  })

  it('should treat a non-existent calendar date as plain text', () => {
    expect(parseSearch('before:2026-02-30')).toEqual([
      { negated: false, field: 'any', text: 'before:2026-02-30' },
    ])
  })

  it('should treat a malformed date as plain text', () => {
    expect(parseSearch('after:yesterday')).toEqual([
      { negated: false, field: 'any', text: 'after:yesterday' },
    ])
  })

  it('should treat an invalid is: value as plain text', () => {
    expect(parseSearch('is:maybe')).toEqual([{ negated: false, field: 'any', text: 'is:maybe' }])
  })

  it('should treat an invalid has: value as plain text', () => {
    expect(parseSearch('has:wings')).toEqual([{ negated: false, field: 'any', text: 'has:wings' }])
  })

  it('should not throw on unbalanced input', () => {
    expect(() => parseSearch('"')).not.toThrow()
    expect(() => parseSearch('-"')).not.toThrow()
    expect(() => parseSearch('subject:"')).not.toThrow()
  })
})

describe('matchesSearch', () => {
  it('should match every email when the terms are empty', () => {
    expect(matchesSearch(makeEmail(), [])).toBe(true)
  })

  it('should match every email when the search is blank', () => {
    expect(matches(makeEmail({ subject: 'anything' }), '  ')).toBe(true)
  })

  describe('plain text terms', () => {
    it('should match the subject', () => {
      expect(matches(makeEmail({ subject: 'Welcome aboard' }), 'welcome')).toBe(true)
    })

    it('should match a From address', () => {
      expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), 'alice')).toBe(true)
    })

    it('should match a From display name', () => {
      expect(
        matches(makeEmail({ from: [{ address: 'a@example.com', name: 'Alice Smith' }] }), 'smith')
      ).toBe(true)
    })

    it('should match a To address', () => {
      expect(matches(makeEmail({ to: [{ address: 'bob@example.com' }] }), 'bob')).toBe(true)
    })

    it('should match a Cc address', () => {
      expect(matches(makeEmail({ cc: [{ address: 'carol@example.com' }] }), 'carol')).toBe(true)
    })

    it('should match the plain text body', () => {
      expect(matches(makeEmail({ text: 'Click to unsubscribe' }), 'unsubscribe')).toBe(true)
    })

    it('should not match text that only appears in the html body', () => {
      expect(matches(makeEmail({ html: '<p>unsubscribe</p>' }), 'unsubscribe')).toBe(false)
    })

    it('should not match when no field contains the text', () => {
      expect(matches(makeEmail({ subject: 'Hello', text: 'World' }), 'missing')).toBe(false)
    })

    it('should match case-insensitively in both directions', () => {
      expect(matches(makeEmail({ subject: 'Welcome' }), 'WELCOME')).toBe(true)
      expect(matches(makeEmail({ subject: 'WELCOME' }), 'welcome')).toBe(true)
    })

    it('should match anywhere inside a field', () => {
      expect(matches(makeEmail({ subject: 'Your invoice is ready' }), 'voic')).toBe(true)
    })
  })

  describe('field operators', () => {
    it('should match from: against the address of a From entry', () => {
      expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), 'from:alice')).toBe(
        true
      )
    })

    it('should match from: against the display name of a From entry', () => {
      expect(
        matches(makeEmail({ from: [{ address: 'a@example.com', name: 'Alice' }] }), 'from:ALICE')
      ).toBe(true)
    })

    it('should not match from: against To entries', () => {
      expect(matches(makeEmail({ to: [{ address: 'alice@example.com' }] }), 'from:alice')).toBe(
        false
      )
    })

    it('should not match from: against the subject', () => {
      expect(matches(makeEmail({ subject: 'alice' }), 'from:alice')).toBe(false)
    })

    it('should match to: against a To address', () => {
      expect(matches(makeEmail({ to: [{ address: 'bob@example.com' }] }), 'to:bob')).toBe(true)
    })

    it('should match to: against a To display name', () => {
      expect(
        matches(makeEmail({ to: [{ address: 'b@example.com', name: 'Bobby' }] }), 'to:bobby')
      ).toBe(true)
    })

    it('should match to: against a Cc entry', () => {
      expect(matches(makeEmail({ cc: [{ address: 'carol@example.com' }] }), 'to:carol')).toBe(true)
    })

    it('should not match to: against From entries', () => {
      expect(matches(makeEmail({ from: [{ address: 'bob@example.com' }] }), 'to:bob')).toBe(false)
    })

    it('should match subject: against the subject only', () => {
      expect(matches(makeEmail({ subject: 'Invoice 7' }), 'subject:invoice')).toBe(true)
      expect(matches(makeEmail({ subject: 'Hello', text: 'invoice' }), 'subject:invoice')).toBe(
        false
      )
    })

    it('should match body: against the plain text body only', () => {
      expect(matches(makeEmail({ text: 'Please unsubscribe' }), 'body:unsubscribe')).toBe(true)
      expect(matches(makeEmail({ subject: 'unsubscribe' }), 'body:unsubscribe')).toBe(false)
    })

    it('should match operator values case-insensitively', () => {
      expect(matches(makeEmail({ subject: 'INVOICE' }), 'SUBJECT:invoice')).toBe(true)
    })
  })

  describe('is: and has:', () => {
    it('should match is:read only for read emails', () => {
      expect(matches(makeEmail({ read: true }), 'is:read')).toBe(true)
      expect(matches(makeEmail({ read: false }), 'is:read')).toBe(false)
    })

    it('should match is:unread only for unread emails', () => {
      expect(matches(makeEmail({ read: false }), 'is:unread')).toBe(true)
      expect(matches(makeEmail({ read: true }), 'is:unread')).toBe(false)
    })

    it('should match has:attachment only with at least one attachment', () => {
      expect(matches(makeEmail({ attachments: [makeAttachment()] }), 'has:attachment')).toBe(true)
      expect(matches(makeEmail({ attachments: [] }), 'has:attachment')).toBe(false)
    })
  })

  describe('sizes', () => {
    it('should treat larger: as strictly larger', () => {
      expect(matches(makeEmail({ size: 102400 }), 'larger:100kb')).toBe(false)
      expect(matches(makeEmail({ size: 102401 }), 'larger:100kb')).toBe(true)
    })

    it('should treat smaller: as strictly smaller', () => {
      expect(matches(makeEmail({ size: 1048576 }), 'smaller:1mb')).toBe(false)
      expect(matches(makeEmail({ size: 1048575 }), 'smaller:1mb')).toBe(true)
    })

    it('should compare a unitless size in bytes', () => {
      expect(matches(makeEmail({ size: 11 }), 'larger:10')).toBe(true)
      expect(matches(makeEmail({ size: 10 }), 'larger:10')).toBe(false)
    })

    it('should match emails inside a size range using both operators', () => {
      expect(matches(makeEmail({ size: 2048 }), 'larger:1kb smaller:3kb')).toBe(true)
      expect(matches(makeEmail({ size: 4096 }), 'larger:1kb smaller:3kb')).toBe(false)
    })
  })

  describe('dates', () => {
    it('should match before: only for emails received before the start of the day', () => {
      expect(matches(makeEmail({ time: new Date(DAY - 1) }), 'before:2026-01-31')).toBe(true)
      expect(matches(makeEmail({ time: new Date(DAY) }), 'before:2026-01-31')).toBe(false)
    })

    it('should match after: for emails received at or after the start of the day', () => {
      expect(matches(makeEmail({ time: new Date(DAY) }), 'after:2026-01-31')).toBe(true)
      expect(matches(makeEmail({ time: new Date(DAY - 1) }), 'after:2026-01-31')).toBe(false)
    })

    it('should match emails between two days', () => {
      const email = makeEmail({ time: new Date(Date.UTC(2026, 0, 15, 8, 30)) })
      expect(matches(email, 'after:2026-01-10 before:2026-01-20')).toBe(true)
      expect(matches(email, 'after:2026-01-16 before:2026-01-20')).toBe(false)
    })
  })

  describe('combining terms', () => {
    it('should require every term to match', () => {
      const email = makeEmail({ subject: 'Invoice', from: [{ address: 'alice@example.com' }] })
      expect(matches(email, 'subject:invoice from:alice')).toBe(true)
      expect(matches(email, 'subject:invoice from:bob')).toBe(false)
    })

    it('should match a quoted phrase containing whitespace', () => {
      expect(matches(makeEmail({ subject: 'Password reset request' }), '"password reset"')).toBe(
        true
      )
      expect(matches(makeEmail({ subject: 'Password and reset' }), '"password reset"')).toBe(false)
    })

    it('should match a quoted operator value containing whitespace', () => {
      expect(
        matches(makeEmail({ subject: 'Password reset request' }), 'subject:"password reset"')
      ).toBe(true)
      expect(matches(makeEmail({ text: 'password reset' }), 'subject:"password reset"')).toBe(false)
    })

    it('should look for literal operator text when the term starts with a quote', () => {
      expect(matches(makeEmail({ subject: 'about from:alice' }), '"from:alice"')).toBe(true)
      expect(matches(makeEmail({ from: [{ address: 'alice@example.com' }] }), '"from:alice"')).toBe(
        false
      )
    })

    it('should match a term with an unknown operator as literal text', () => {
      expect(
        matches(makeEmail({ subject: 'see https://example.com now' }), 'https://example.com')
      ).toBe(true)
      expect(matches(makeEmail({ subject: 'see example.com now' }), 'https://example.com')).toBe(
        false
      )
    })

    it('should look for the literal text of an invalid size', () => {
      expect(matches(makeEmail({ subject: 'larger:huge', size: 5 }), 'larger:huge')).toBe(true)
      expect(matches(makeEmail({ subject: 'nothing', size: 5000 }), 'larger:huge')).toBe(false)
    })

    it('should look for the literal text of an invalid date', () => {
      expect(matches(makeEmail({ subject: 'before:2026-02-30' }), 'before:2026-02-30')).toBe(true)
      expect(matches(makeEmail({ subject: 'nothing' }), 'before:2026-02-30')).toBe(false)
    })
  })

  describe('negation', () => {
    it('should exclude emails matching a negated field term', () => {
      const email = makeEmail({ from: [{ address: 'alice@example.com' }] })
      expect(matches(email, '-from:alice')).toBe(false)
      expect(matches(email, '-from:bob')).toBe(true)
    })

    it('should exclude emails matching a negated quoted phrase', () => {
      expect(matches(makeEmail({ subject: 'Password reset' }), '-"password reset"')).toBe(false)
      expect(matches(makeEmail({ subject: 'Welcome' }), '-"password reset"')).toBe(true)
    })

    it('should negate is:read', () => {
      expect(matches(makeEmail({ read: true }), '-is:read')).toBe(false)
      expect(matches(makeEmail({ read: false }), '-is:read')).toBe(true)
    })

    it('should negate has:attachment', () => {
      expect(matches(makeEmail({ attachments: [makeAttachment()] }), '-has:attachment')).toBe(false)
      expect(matches(makeEmail({ attachments: [] }), '-has:attachment')).toBe(true)
    })

    it('should negate a size comparison', () => {
      expect(matches(makeEmail({ size: 102400 }), '-larger:100kb')).toBe(true)
      expect(matches(makeEmail({ size: 102401 }), '-larger:100kb')).toBe(false)
    })

    it('should negate a date comparison', () => {
      expect(matches(makeEmail({ time: new Date(DAY) }), '-before:2026-01-31')).toBe(true)
      expect(matches(makeEmail({ time: new Date(DAY - 1) }), '-before:2026-01-31')).toBe(false)
    })

    it('should combine a negated term with a positive term', () => {
      const email = makeEmail({ subject: 'Invoice', from: [{ address: 'alice@example.com' }] })
      expect(matches(email, 'subject:invoice -from:bob')).toBe(true)
      expect(matches(email, 'subject:invoice -from:alice')).toBe(false)
    })

    it('should search for a lone dash as plain text', () => {
      expect(matches(makeEmail({ subject: 'a - b' }), '-')).toBe(true)
      expect(matches(makeEmail({ subject: 'ab' }), '-')).toBe(false)
    })
  })
})
