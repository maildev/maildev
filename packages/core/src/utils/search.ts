import type { Address, Email } from '../types/index.js'

/**
 * One parsed term of a search. Every term carries the value its field compares
 * against, so matching never has to parse or validate again.
 */
export type SearchTerm = { negated: boolean } & (
  | { field: 'any' | 'from' | 'to' | 'subject' | 'body'; text: string }
  | { field: 'read'; read: boolean }
  | { field: 'attachment' }
  | { field: 'larger' | 'smaller'; bytes: number }
  | { field: 'before' | 'after'; time: number }
)

type Condition = SearchTerm extends infer T
  ? T extends unknown
    ? Omit<T, 'negated'>
    : never
  : never

const SIZE_UNITS: Record<string, number> = { '': 1, b: 1, kb: 1024, mb: 1024 * 1024 }

function parseSize(value: string): number | undefined {
  const match = /^(\d+)(b|kb|mb)?$/.exec(value.toLowerCase())
  return match ? Number(match[1]) * SIZE_UNITS[match[2] ?? '']! : undefined
}

function parseDay(value: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const date = new Date(`${value}T00:00:00.000Z`)
  // Date rolls 2026-02-30 over to March instead of rejecting it.
  const valid = !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
  return valid ? date.getTime() : undefined
}

function parseOperator(name: string, value: string): Condition | undefined {
  if (!value) return undefined
  switch (name) {
    case 'from':
    case 'to':
    case 'subject':
    case 'body':
      return { field: name, text: value }
    case 'is': {
      const state = value.toLowerCase()
      return state === 'read' || state === 'unread'
        ? { field: 'read', read: state === 'read' }
        : undefined
    }
    case 'has':
      return value.toLowerCase() === 'attachment' ? { field: 'attachment' } : undefined
    case 'larger':
    case 'smaller': {
      const bytes = parseSize(value)
      return bytes === undefined ? undefined : { field: name, bytes }
    }
    case 'before':
    case 'after': {
      const time = parseDay(value)
      return time === undefined ? undefined : { field: name, time }
    }
    default:
      return undefined
  }
}

/**
 * Parse a search into terms. See "Search operators" in docs/rest.md for the
 * syntax. Never throws: anything that is not a valid operator is plain text.
 * @param search - Search as typed by the user
 * @returns Parsed terms, empty when the search is blank
 */
export function parseSearch(search: string): SearchTerm[] {
  const terms: SearchTerm[] = []
  const pattern = /(-?)(?:([a-z]+):)?(?:"([^"]*)(?:"|$)|(\S+))/gi

  for (const match of search.matchAll(pattern)) {
    const [raw, minus, operator, quoted, bare] = match
    const value = quoted ?? bare ?? ''
    const negated = minus === '-'
    const condition = operator ? parseOperator(operator.toLowerCase(), value) : undefined
    const text = operator ? raw.slice(minus!.length).replaceAll('"', '') : value
    if (condition) terms.push({ negated, ...condition })
    else if (text) terms.push({ negated, field: 'any', text })
  }

  return terms
}

function includes(text: string | undefined, needle: string): boolean {
  return text?.toLowerCase().includes(needle.toLowerCase()) ?? false
}

function addressIncludes(addresses: Address[] | undefined, needle: string): boolean {
  return addresses?.some((a) => includes(a.address, needle) || includes(a.name, needle)) ?? false
}

function matchesTerm(email: Email, term: SearchTerm): boolean {
  switch (term.field) {
    case 'any':
      return (
        includes(email.subject, term.text) ||
        includes(email.text, term.text) ||
        [email.from, email.to, email.cc].some((list) => addressIncludes(list, term.text))
      )
    case 'from':
      return addressIncludes(email.from, term.text)
    case 'to':
      return addressIncludes(email.to, term.text) || addressIncludes(email.cc, term.text)
    case 'subject':
      return includes(email.subject, term.text)
    case 'body':
      return includes(email.text, term.text)
    case 'read':
      return email.read === term.read
    case 'attachment':
      return email.attachments.length > 0
    case 'larger':
      return email.size > term.bytes
    case 'smaller':
      return email.size < term.bytes
    case 'before':
      return new Date(email.time).getTime() < term.time
    case 'after':
      return new Date(email.time).getTime() >= term.time
  }
}

/**
 * Check an email against a parsed search
 * @param email - Email to test
 * @param terms - Terms from {@link parseSearch}
 * @returns Whether every term matches. An empty list matches everything.
 */
export function matchesSearch(email: Email, terms: readonly SearchTerm[]): boolean {
  return terms.every((term) => matchesTerm(email, term) !== term.negated)
}
