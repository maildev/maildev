// Measures runs of the test generation workflow (issue #4).
//
//   node .github/scripts/test-gen/metrics.mjs --run <id> --data <dir>   one run, from its artifacts
//   node .github/scripts/test-gen/metrics.mjs                           all runs so far
//   node .github/scripts/test-gen/metrics.mjs --workflow ci.yml         timings of another workflow
//
// Timings come from the GitHub API and need no login in a public repository.
// Test results of past runs are in their artifacts. Reading those needs GH_TOKEN
// or `gh auth login`.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { readJSON, run as execute } from './common.mjs'

// List price of a standard Linux runner. Public repositories pay nothing.
// https://docs.github.com/en/billing/reference/actions-runner-pricing
const usdPerMinute = 0.006
const usdPerEuro = 1.0662 // ECB reference rate, 2026-12-29

const sum = (values) => values.reduce((total, value) => total + value, 0)
const seconds = (from, to) => (Date.parse(to) - Date.parse(from)) / 1000

// The metrics job is left out, so that measuring does not change the result.
// Returns undefined for runs that did no work or were cancelled.
export function measureTimes(run, allJobs) {
  const jobs = allJobs.filter(
    (job) =>
      job.name !== 'metrics' &&
      job.run_attempt === run.run_attempt &&
      job.completed_at &&
      job.conclusion !== 'skipped'
  )
  if (!jobs.length || jobs.some((job) => job.conclusion === 'cancelled')) return
  const times = jobs.map((job) => ({
    name: job.name,
    seconds: seconds(job.started_at, job.completed_at),
  }))
  const end = jobs
    .map((job) => job.completed_at)
    .sort()
    .at(-1)
  const find = (name) => jobs.find((job) => job.name === name)
  return {
    succeeded: jobs.every((job) => job.conclusion === 'success'),
    pipelineSeconds: seconds(run.run_started_at, end),
    jobs: times,
    runnerSeconds: sum(times.map((job) => job.seconds)),
    // GitHub bills every job by the started minute.
    listPriceEuro:
      (sum(times.map((job) => Math.ceil(job.seconds / 60))) * usdPerMinute) / usdPerEuro,
    // From the moment the gaps are known until the tests for them are checked.
    gapToTestSeconds:
      find('plan') && find('verify')
        ? seconds(find('plan').completed_at, find('verify').completed_at)
        : undefined,
  }
}

export function measureTests(plan, candidates = [], verdicts = []) {
  const mutations = verdicts.map((v) => v.mutation).filter(Boolean)
  const count = (list) => sum(verdicts.map((v) => v[list].length))
  return {
    model: candidates[0]?.model,
    planned: plan.targets.length,
    accepted: verdicts.filter((v) => v.status === 'accepted').length,
    ranWithSuite: verdicts.filter((v) => v.suite).length,
    brokeSuite: verdicts.filter((v) => v.suite === 'failed').length,
    testsWritten: sum(verdicts.map((v) => v.written ?? 0)),
    testsKept: sum(verdicts.filter((v) => v.status === 'accepted').map((v) => v.tests)),
    disputed: count('disputed'),
    flaky: count('flaky'),
    weak: count('weak'),
    mutants: sum(mutations.map((m) => m.total)),
    caughtBefore: sum(mutations.map((m) => m.before)),
    caughtAfter: sum(mutations.map((m) => m.after)),
    modelSeconds: sum(candidates.map((c) => c.durationMs ?? 0)) / 1000,
    inputTokens: sum(candidates.map((c) => c.usage?.prompt_tokens ?? 0)),
    outputTokens: sum(candidates.map((c) => c.usage?.completion_tokens ?? 0)),
    // A request without usage would make the token count look too low.
    requestsWithoutUsage: candidates.filter((c) => !c.usage).length,
  }
}

const clock = (s) =>
  s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`
const euro = (value) => `€${value.toFixed(4)}`
const number = (value) => Math.round(value).toLocaleString('en-US')
const share = (part, total) =>
  total ? `${Math.round((100 * part) / total)}% (${part} of ${total})` : '—'

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function spread(values, format) {
  const known = values.filter((value) => value !== undefined)
  if (!known.length) return '—'
  if (known.length === 1) return format(known[0])
  return `${format(median(known))} (${format(Math.min(...known))} to ${format(Math.max(...known))})`
}

// Durations, tokens and cost are medians. Rates are taken over all runs together.
export function summarize(runs, title) {
  const times = runs.map((r) => r.times)
  const tests = runs.map((r) => r.tests).filter(Boolean)
  const total = (key) => sum(tests.map((t) => t[key]))
  const rows = [
    [
      'Pipeline duration',
      spread(
        times.map((t) => t.pipelineSeconds),
        clock
      ),
    ],
    ...[...new Set(times.flatMap((t) => t.jobs.map((job) => job.name)))].map((name) => [
      `Job duration: ${name}`,
      spread(
        times.map((t) => t.jobs.find((job) => job.name === name)?.seconds),
        clock
      ),
    ]),
    ['Pipeline success rate', share(times.filter((t) => t.succeeded).length, times.length)],
    [
      'Runner time',
      spread(
        times.map((t) => t.runnerSeconds),
        clock
      ),
    ],
    [
      'Pipeline cost at list price',
      spread(
        times.map((t) => t.listPriceEuro),
        euro
      ),
    ],
  ]
  if (tests.length)
    rows.push(
      [
        'Time from gap to checked test',
        spread(
          runs.map((r) => (r.tests?.accepted ? r.times.gapToTestSeconds : undefined)),
          clock
        ),
      ],
      ['Generation success rate', share(total('accepted'), total('planned'))],
      ['Regression rate', share(total('brokeSuite'), total('ranWithSuite'))],
      [
        'Model time',
        spread(
          tests.map((t) => t.modelSeconds),
          clock
        ),
      ],
      [
        'Input tokens',
        spread(
          tests.map((t) => t.inputTokens),
          number
        ),
      ],
      [
        'Output tokens',
        spread(
          tests.map((t) => t.outputTokens),
          number
        ),
      ],
      ['Tests kept', share(total('testsKept'), total('testsWritten'))],
      ['Tests disputed, flaky, weak', `${total('disputed')}, ${total('flaky')}, ${total('weak')}`],
      ['Mutants caught before', share(total('caughtBefore'), total('mutants'))],
      ['Mutants caught after', share(total('caughtAfter'), total('mutants'))]
    )
  const notes = []
  if (tests.length < runs.length)
    notes.push(`Test results are known for ${tests.length} of ${runs.length} runs.`)
  if (total('requestsWithoutUsage'))
    notes.push(`${total('requestsWithoutUsage')} model requests reported no token usage.`)
  return [
    `## ${title}`,
    '',
    '| Metric | Value |',
    '| --- | --- |',
    ...rows.map((row) => `| ${row.join(' | ')} |`),
    '',
    ...notes.flatMap((note) => [note, '']),
  ].join('\n')
}

if (import.meta.filename === process.argv[1]) {
  const { values: options } = parseArgs({
    options: {
      run: { type: 'string' },
      data: { type: 'string', default: '.' },
      out: { type: 'string', default: 'metrics.json' },
      workflow: { type: 'string', default: 'unit-test-gen.yml' },
      repo: {
        type: 'string',
        default: process.env.GITHUB_REPOSITORY ?? 'FreakeyPlays/agentic-pipeline',
      },
    },
  })
  const token = process.env.GH_TOKEN || execute('gh', ['auth', 'token']).stdout.trim()

  const api = async (path) => {
    const response = await fetch(`https://api.github.com/repos/${options.repo}/actions/${path}`, {
      headers: {
        accept: 'application/vnd.github+json',
        ...(token && { authorization: 'Bearer ' + token }),
      },
    })
    if (response.headers.get('x-ratelimit-remaining') === '0' && !response.ok)
      throw Error('GitHub API limit reached. Without a login it is 60 requests per hour.')
    if (!response.ok) throw Error(`GitHub API: HTTP ${response.status} for ${path}`)
    return response.json()
  }
  const readTimes = async (run) =>
    measureTimes(run, (await api(`runs/${run.id}/jobs?per_page=100`)).jobs)

  // Undefined if the run failed before it could measure, or if there is no token.
  const downloadTests = (run) => {
    const directory = mkdtempSync(join(tmpdir(), 'test-gen-metrics-'))
    try {
      const name = `test-gen-metrics-${run.run_attempt}`
      const args = ['run', 'download', String(run.id), '-R', options.repo, '-n', name]
      const { ok } = execute('gh', [...args, '-D', directory], { env: { GH_TOKEN: token } })
      return ok ? readJSON(join(directory, 'metrics.json')).tests : undefined
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }

  if (options.run) {
    const run = await api(`runs/${options.run}`)
    const times = await readTimes(run)
    if (!times) throw Error('This run did no work or was cancelled')
    const read = (name) =>
      existsSync(join(options.data, name)) ? readJSON(join(options.data, name)) : undefined
    const plan = read('plan.json')
    const tests = plan && measureTests(plan, read('candidates.json'), read('verdict.json'))
    const result = { runId: run.id, attempt: run.run_attempt, sha: run.head_sha, times, tests }
    writeFileSync(options.out, JSON.stringify(result, null, 2))
    console.log(summarize([result], 'Metrics of this run'))
  } else {
    // GitHub does not know a workflow before its first run.
    const { workflows } = await api('workflows?per_page=100')
    const known = workflows.some(({ path }) => path.endsWith('/' + options.workflow))
    const { workflow_runs: found } = known
      ? await api(`workflows/${options.workflow}/runs?status=completed&per_page=100`)
      : { workflow_runs: [] }
    const measured = await Promise.all(
      found.map(async (run) => ({ run, times: await readTimes(run) }))
    )
    const runs = measured
      .filter(({ times }) => times)
      .map(({ run, times }) => ({ times, tests: token ? downloadTests(run) : undefined }))
    if (runs.length)
      console.log(summarize(runs, `Baseline of ${options.workflow}, ${runs.length} runs`))
    else console.log(`No finished runs of ${options.workflow} yet.`)
    if (!token) console.error('Not logged in to GitHub, so only timings are shown.')
  }
}
