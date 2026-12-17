import { describe, it, expect } from 'vitest'
import { matchesSearch, parseSearch } from '../utils/search.js'
import type { Email } from '../types/index.js'

const email = (subject: string): Email => ({
  id: 'a',
  time: new Date(0),
  read: false,
  subject,
  source: '',
  size: 1,
  sizeHuman: '1 Bytes',
  from: [],
  to: [],
  headers: {},
  attachments: [],
  envelope: { from: { address: 'a@example.com' }, to: [] },
})
const matches = (search: string, subject: string) =>
  matchesSearch(email(subject), parseSearch(search))

describe('whitespace inside quotes', () => {
  it('is part of the text', () => {
    expect(matches('" bob"', 'kabob')).toBe(false)
    expect(matches('" bob"', 'hi bob')).toBe(true)
  })

  it('can be the whole text', () => {
    expect(matches('" "', 'nospace')).toBe(false)
    expect(matches('-" "', 'nospace')).toBe(true)
  })
})
