import test from 'node:test'
import assert from 'node:assert/strict'
import { runWorkflow } from './agent-workflow.mjs'
import guard from './pi-tool-guard.mjs'

const ids = ['test', 'typecheck', 'build']
const input = {
  failures: ids.map((id) => ({ id })),
  diff: 'diff',
  editable: ['packages/a/src/a.ts'],
}
const fixed = { summary: 'fixed' }

for (const mode of ['single', 'multi']) {
  test(mode + ' can repair directly', async () => {
    const result = await runWorkflow(mode, input, { calls: 0 }, (role, data, turns, prompt) => {
      assert.equal(role, 'healer')
      assert.equal(data, input)
      assert.equal(turns, 6)
      assert.equal(prompt.includes('delegate'), mode === 'multi')
      return fixed
    })
    assert.equal(result, fixed)
  })
}

test('isolates three diagnoses and reserves two healer turns', async () => {
  const metrics = { calls: 0 }
  const sessions = []
  const result = await runWorkflow('multi', input, metrics, (role, data, turns) => {
    sessions.push([role, turns])
    if (++metrics.calls === 1) return { delegate: ids }
    if (role !== 'healer') {
      assert.deepEqual(data, { diff: 'diff', failures: [{ id: role }] })
      return { diagnosis: role }
    }
    assert.deepEqual(data.diagnoses, { test: 'test', typecheck: 'typecheck', build: 'build' })
    return fixed
  })
  assert.equal(result, fixed)
  assert.deepEqual(sessions, [
    ['healer', 6],
    ['test', 1],
    ['typecheck', 1],
    ['build', 1],
    ['healer', 2],
  ])
})

for (const [mode, delegate, metrics, code] of [
  ['single', ['test'], {}, 'INVALID_RESPONSE'],
  ['multi', ['lint'], {}, 'INVALID_RESPONSE'],
  ['multi', ['test', 'test'], {}, 'INVALID_RESPONSE'],
  ['multi', ['test'], { edited: true }, 'INVALID_RESPONSE'],
  ['multi', ids, { calls: 2 }, 'BUDGET_EXHAUSTED'],
]) {
  test('rejects ' + JSON.stringify({ mode, delegate, metrics }), async () => {
    await assert.rejects(
      runWorkflow(mode, input, metrics, () => ({ delegate })),
      { code }
    )
  })
}

test('specialist tools are read-only and disabled for a single turn', (t) => {
  const prior = process.env
  t.after(() => {
    process.env = prior
  })
  for (const turns of [1, 3]) {
    process.env = { ...prior, CI_EDITABLE: '[]', CI_TURNS: String(turns) }
    const handlers = {}
    let active
    guard({
      on: (name, fn) => {
        handlers[name] = fn
      },
      setActiveTools: (tools) => {
        active = tools
      },
    })
    handlers.session_start()
    assert.deepEqual(active, turns === 1 ? [] : ['read', 'ls'])
    assert.ok(handlers.tool_call({ toolName: 'edit', input: { path: input.editable[0] } }).block)
    assert.ok(
      handlers.tool_call({ toolName: 'read', input: { path: 'packages/a/src/a.test.ts' } }).block
    )
  }
})
