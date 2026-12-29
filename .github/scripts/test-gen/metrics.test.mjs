// Run from the repository root:
//
//   node --test .github/scripts/test-gen/metrics.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { measureTests, measureTimes, summarize } from './metrics.mjs'

const at = (time) => `2026-12-29T10:${time}Z`
const run = { run_attempt: 1, run_started_at: at('00:00') }
const job = (name, from, to, conclusion = 'success') => ({
  name,
  conclusion,
  run_attempt: 1,
  started_at: at(from),
  completed_at: to && at(to),
})
const jobs = [
  job('plan', '00:10', '01:20'),
  job('generate', '01:30', '02:00'),
  job('verify', '02:10', '04:20'),
]

test('measures a run without the metrics job', () => {
  const times = measureTimes(run, [...jobs, job('metrics', '04:30', undefined, null)])
  assert.equal(times.succeeded, true)
  assert.equal(times.pipelineSeconds, 260)
  assert.equal(times.runnerSeconds, 70 + 30 + 130)
  assert.equal(times.gapToTestSeconds, 180)
  // 2, 1 and 3 started minutes
  assert.equal(times.listPriceEuro, (6 * 0.006) / 1.0662)
})

test('counts a failed run, but not a skipped or cancelled one', () => {
  const failed = [jobs[0], job('generate', '01:30', '02:00', 'failure')]
  assert.equal(measureTimes(run, failed).succeeded, false)
  assert.equal(measureTimes(run, failed).gapToTestSeconds, undefined)
  assert.equal(measureTimes(run, [job('plan', '00:00', '00:00', 'skipped')]), undefined)
  assert.equal(measureTimes(run, [job('plan', '00:10', '00:20', 'cancelled')]), undefined)
})

const plan = { targets: [{}, {}, {}] }
const candidates = [
  { usage: { prompt_tokens: 1000, completion_tokens: 500 }, durationMs: 2000 },
  // Unusable replies cost tokens too.
  { error: 'Model output truncated', usage: { prompt_tokens: 1000, completion_tokens: 8192 } },
  { error: 'Model request failed (HTTP 429)', durationMs: 100 },
]
const empty = { disputed: [], flaky: [], weak: [] }
const verdicts = [
  {
    ...empty,
    status: 'accepted',
    suite: 'passed',
    written: 10,
    tests: 8,
    disputed: [{}, {}],
    mutation: { total: 20, before: 5, after: 15 },
  },
  { ...empty, status: 'rejected' },
  { ...empty, status: 'rejected' },
]

test('counts tests, tokens and mutants of all files', () => {
  const tests = measureTests(plan, candidates, verdicts)
  assert.equal(tests.planned, 3)
  assert.equal(tests.accepted, 1)
  assert.equal(tests.inputTokens, 2000)
  assert.equal(tests.outputTokens, 8692)
  assert.equal(tests.requestsWithoutUsage, 1)
  assert.equal(tests.testsKept, 8)
  assert.equal(tests.disputed, 2)
})

test('counts a file that breaks the existing tests as a regression', () => {
  const broken = { ...empty, status: 'rejected', suite: 'failed', written: 3, tests: 3 }
  const tests = measureTests(plan, candidates, [verdicts[0], broken])
  assert.equal(tests.brokeSuite, 1)
  assert.equal(tests.ranWithSuite, 2)
  assert.equal(tests.testsKept, 8)
})

test('shows rates with their counts and says which runs have no test results', () => {
  const times = measureTimes(run, jobs)
  const text = summarize(
    [{ times, tests: measureTests(plan, candidates, verdicts) }, { times }],
    'Baseline'
  )
  assert.match(text, /Generation success rate \| 33% \(1 of 3\)/)
  assert.match(text, /Regression rate \| 0% \(0 of 1\)/)
  assert.match(text, /Mutants caught after \| 75% \(15 of 20\)/)
  assert.match(text, /known for 1 of 2 runs/)
  assert.match(text, /1 model requests reported no token usage/)
})

test('measures a run whose generate job failed', () => {
  const tests = measureTests(plan)
  assert.equal(tests.accepted, 0)
  assert.match(
    summarize([{ times: measureTimes(run, jobs.slice(0, 1)), tests }], 'Run'),
    /Regression rate \| — \|/
  )
})
