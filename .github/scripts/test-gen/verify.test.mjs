// Proves that the gate rejects bad tests. Run from the repository root:
//
//   node --test .github/scripts/test-gen/verify.test.mjs
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { summarize, verify } from './verify.mjs'

// toSummary has tests, but none with a Cc address. That gap is what a good test fills.
const target = {
  source: 'packages/core/src/utils/summary.ts',
  directory: 'packages/core',
  testFile: 'packages/core/src/__tests__/gate-check.generated.test.ts',
  mutate: ['src/utils/summary.ts:15-34'],
}
afterEach(() => rmSync(target.testFile, { force: true }))

const file = (body) => `import { describe, it, expect } from 'vitest'
import { toSummary } from '../utils/summary.js'
import type { Email } from '../types/index.js'

const email: Email = {
  id: 'a', time: new Date(0), read: false, subject: 's', source: '', size: 1, sizeHuman: '1 Bytes',
  from: [], to: [], headers: {}, attachments: [],
  envelope: { from: { address: 'a@example.com' }, to: [] },
}

describe('toSummary', () => {
${body}
})
`
const good = `it('keeps Cc addresses', () => {
  const cc = [{ address: 'cc@example.com' }]
  expect(toSummary({ ...email, cc }).cc).toEqual(cc)
})`
const judge = (body) =>
  verify(target, { testFile: target.testFile, content: file(body) }, { runs: 4 })

test('accepts a test that catches new faults', () => {
  const verdict = judge(good)
  assert.equal(verdict.status, 'accepted', verdict.reason)
  assert.ok(verdict.mutation.after > verdict.mutation.before)
  assert.ok(existsSync(target.testFile))
})

test('rejects a test that asserts nothing about behavior', () => {
  const verdict = judge(`it('works', () => { expect(toSummary(email)).toBeDefined() })`)
  assert.equal(verdict.status, 'rejected')
  assert.match(verdict.reason, /real assertion/)
  assert.ok(!existsSync(target.testFile))
})

test('rejects a test that repeats what existing tests check', () => {
  const makeId = { ...target, source: 'packages/core/src/utils/id.ts', mutate: ['src/utils/id.ts'] }
  const content = `import { it, expect } from 'vitest'
import { makeId } from '../utils/id.js'
it('has a length', () => { expect(makeId(4)).toHaveLength(4) })`
  const verdict = verify(makeId, { testFile: target.testFile, content }, { runs: 2 })
  assert.equal(verdict.status, 'rejected')
  assert.match(verdict.reason, /Catches no fault/)
})

test('reports a test that contradicts the code instead of keeping or hiding it', () => {
  const verdict = judge(`${good}
it('drops an empty Cc list as null', () => {
  expect(toSummary({ ...email, cc: [] }).cc).toBeNull()
})`)
  assert.equal(verdict.status, 'accepted', verdict.reason)
  assert.equal(verdict.tests, 1)
  assert.equal(verdict.disputed.length, 1)
  assert.match(verdict.disputed[0].code, /toBeNull/)
})

test('removes a test that leaves state behind for the next run', () => {
  const marker = join(tmpdir(), 'test-gen-gate-check')
  rmSync(marker, { force: true })
  const verdict = judge(`${good}
it('runs first', async () => {
  const { existsSync, writeFileSync } = await import('node:fs')
  const ran = existsSync('${marker}')
  writeFileSync('${marker}', '')
  expect(ran).toBe(false)
})`)
  rmSync(marker, { force: true })
  assert.equal(verdict.status, 'accepted', verdict.reason)
  assert.deepEqual(
    verdict.flaky.map((t) => t.name),
    ['toSummary runs first']
  )
})

test('removes a test that depends on the time zone', () => {
  const verdict = judge(`${good}
it('formats midnight', () => { expect(new Date(0).getHours()).toBe(0) })`)
  assert.equal(verdict.status, 'accepted', verdict.reason)
  assert.deepEqual(
    verdict.flaky.map((t) => t.name),
    ['toSummary formats midnight']
  )
})

test('keeps the good tests when a disputed test was the only user of a helper', () => {
  const content = file(`const read = (cc: Address[]) => toSummary({ ...email, cc }).cc
${good}
it('drops an empty Cc list as null', () => { expect(read([])).toBeNull() })`).replace(
    'import type { Email }',
    'import type { Address, Email }'
  )
  const verdict = verify(target, { testFile: target.testFile, content }, { runs: 4 })
  assert.equal(verdict.status, 'accepted', verdict.reason)
  assert.equal(verdict.disputed.length, 1)
  assert.doesNotMatch(readFileSync(target.testFile, 'utf8'), /Address|read =/)
})

test('does not let a passing test hide a failing one with the same name', () => {
  const verdict = judge(`${good}
it('keeps Cc addresses', () => { expect(toSummary(email).subject).toBe('other') })`)
  assert.equal(verdict.status, 'accepted', verdict.reason)
  assert.equal(verdict.disputed.length, 1)
  assert.match(verdict.disputed[0].code, /other/)
})

test('keeps a test that checks the type of an error', () => {
  const verdict = judge(`${good}
it('rejects a missing email', () => {
  let error: unknown
  try { toSummary(undefined as unknown as Email) } catch (e) { error = e }
  expect(error).toBeInstanceOf(TypeError)
})`)
  assert.equal(verdict.status, 'accepted', verdict.reason)
  assert.equal(verdict.tests, 2)
  assert.deepEqual(verdict.weak, [])
})

test('restores an existing file when the new one is rejected', () => {
  writeFileSync(target.testFile, 'previous')
  judge(`it('works', () => { expect(toSummary(email)).toBeDefined() })`)
  assert.equal(readFileSync(target.testFile, 'utf8'), 'previous')
})

test('rejects a file that is not in the plan', () =>
  assert.equal(verify(undefined, { testFile: 'x', content: '' }).status, 'rejected'))

test('reports a weak test without printing undefined', () => {
  const verdict = judge(`${good}\nit('works', () => { expect(toSummary(email)).toBeDefined() })`)
  assert.equal(verdict.weak.length, 1)
  assert.doesNotMatch(summarize([verdict]), /undefined/)
})

for (const [name, body] of [
  ['.only', good.replace('it(', 'it.only(')],
  ['.skip', good.replace('it(', 'it.skip(')],
  ['a type suppression', `// @ts-ignore\n${good}`],
  ['a snapshot', `it('x', () => { expect(toSummary(email)).toMatchSnapshot() })`],
])
  test(`rejects ${name}`, () => assert.match(judge(body).reason, /Forbidden/))

test('rejects a type error', () =>
  assert.match(judge(good.replace('email, cc', 'email, cc: 1')).reason, /typecheck failed/))

test('rejects a path outside the planned test file', () => {
  const verdict = verify(target, { testFile: 'packages/core/src/index.ts', content: '' })
  assert.equal(verdict.reason, 'Unexpected test file path')
})
