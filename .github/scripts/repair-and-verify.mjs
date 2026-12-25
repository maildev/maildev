import { runWorkflow, maxCalls } from './agent-workflow.mjs'
import { spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  copyFileSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createInterface } from 'node:readline'
import { createTrace, RepairError } from './agent-trace.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { source, decide, repairHistory, maxAttempts } from './repair-policy.cjs'
import { sanitize } from './format-ci-logs.cjs'

const env = process.env
// Keep the model key out of Git and project subprocesses. Only Pi receives it.
const apiKey = env.LLM_API_KEY
delete env.LLM_API_KEY
const checkout = realpathSync('source')

const agents = fileURLToPath(new URL('../agents/', import.meta.url))
const guard = fileURLToPath(new URL('./pi-tool-guard.mjs', import.meta.url))
const readJSON = (path) => JSON.parse(readFileSync(path, 'utf8'))

const healing = readJSON(join(agents, 'healing.json'))
const clean = (value) =>
  sanitize(apiKey ? String(value).replaceAll(apiKey, '***') : String(value))
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 350)
class ConfigurationError extends Error {}

function configure(directory, metrics) {
  const defaultProvider = 'saia'
  const { model: defaultModel, thinking: defaultThinkingLevel = 'off' } = healing
  const provider = readJSON(join(agents, 'models.json')).providers[defaultProvider]
  const model = provider?.models.find((m) => m.id === defaultModel)
  if (!model) throw new ConfigurationError('Unknown model in models.json')
  if (
    !['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(defaultThinkingLevel) ||
    (!model.reasoning && defaultThinkingLevel !== 'off')
  )
    throw new ConfigurationError('Unsupported thinking setting for selected model')
  const url = new URL(provider.baseUrl)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new ConfigurationError('Invalid model endpoint')
  metrics.model = defaultModel
  metrics.thinking =
    model.compat?.supportsReasoningEffort === false ? 'model-managed' : defaultThinkingLevel
  // Keep the CI runtime policy fixed. The trusted guard enables tools on session start.
  const piSettings = {
    defaultProvider,
    defaultModel,
    defaultThinkingLevel,
    defaultTools: [],
    retry: { enabled: false, provider: { timeoutMs: 60000, maxRetries: 0 } },
    compaction: { enabled: false },
  }
  writeFileSync(join(directory, 'settings.json'), JSON.stringify(piSettings))
  copyFileSync(join(agents, 'models.json'), join(directory, 'models.json'))
}

// One Pi process can make multiple model calls and execute native tools.
async function runPi(directory, input, metrics, timeout, trace, turns, prompt) {
  const limit = metrics.calls + turns
  if (!apiKey) throw new RepairError('AUTH_ERROR', 'Missing LLM_API_KEY')
  // Project-local Pi settings must never override the trusted agent configuration.
  if (lstatSync(join(checkout, '.pi'), { throwIfNoEntry: false }))
    throw new RepairError('POLICY_REJECTED', 'Project Pi settings forbidden')
  const child = spawn(
    'pi',
    [
      '--print',
      '--mode',
      'json',
      '--agent-dir',
      directory,
      '--system-prompt',
      prompt,
      '--offline',
      '--no-session',
      '--no-extensions',
      '--extension',
      guard,
      '--no-mcp',
      '--no-skills',
      '--no-prompt-templates',
      '--no-themes',
      '--no-context-files',
      '--no-approve',
    ],
    {
      cwd: checkout,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        HOME: directory,
        PATH: env.PATH,
        LLM_API_KEY: apiKey,
        CI_EDITABLE: JSON.stringify(input.editable ?? []),
        CI_TURNS: String(turns),
      },
    }
  )
  const session = trace.session()
  const exit = new Promise((resolve) => {
    child.once('error', () => resolve(-1))
    child.once('close', resolve)
  })
  const timer = setTimeout(() => child.kill('SIGKILL'), timeout)
  child.stdin.on('error', () => {}) // A failed launch can close stdin before the write.
  child.stdin.end(JSON.stringify({ ...input, turns }))
  let bytes = 0
  child.stdout.on('data', (chunk) => {
    bytes += chunk.length
    if (bytes > 16 * 1024 * 1024) child.kill('SIGKILL')
  })
  try {
    for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
      if (line.trim()) session.accept(JSON.parse(line))
    }
    const status = await exit
    if (bytes > 16 * 1024 * 1024)
      throw new RepairError('INVALID_RESPONSE', 'Pi output limit exceeded')
    if (child.killed) throw new RepairError('TIMEOUT', 'Pi session timed out')
    if (status === -1) throw new RepairError('AGENT_ERROR', 'Pi failed to start')
    if (metrics.calls > limit || metrics.calls > maxCalls)
      throw new RepairError('BUDGET_EXHAUSTED', 'Model call limit exceeded')
    const result = session.result()
    if (status !== 0) throw new RepairError('AGENT_ERROR', 'Pi exited unsuccessfully')
    return result
  } finally {
    clearTimeout(timer)
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    await exit
  }
}

function pnpm(...args) {
  const result = spawnSync('pnpm', args, {
    cwd: checkout,
    env: { PATH: env.PATH, HOME: env.HOME, CI: 'true' },
    stdio: 'ignore',
    timeout: 120000,
  })
  if (result.error?.code === 'ETIMEDOUT')
    throw new RepairError('TIMEOUT', 'Project command timed out')
  if (result.error || result.signal) throw Error('Project command interrupted')
  return result.status === 0
}

async function heal(report, repo) {
  const start = Date.now()
  const completed = repairHistory(checkout, report.head).length
  const metrics = {
    agentMode: healing.agentMode === undefined ? 'single' : healing.agentMode,
    maxAttempts: maxAttempts(healing),
    autoFix: healing.autoFix ?? true,
    tokens: 0,
    tools: 0,
    agentMs: 0,
    runAttempt: Number(env.GITHUB_RUN_ATTEMPT || 1),
    calls: 0,
    attempt: completed + 1,
    lines: 0,
    head: report.head,
    runId: report.runId,
  }
  const trace = createTrace(metrics)
  trace.log('healing.start')
  const finish = (state, summary, changes = [], code = 'CONFIG_ERROR', httpStatus) => {
    const status = state === 'ready' ? 'PATCH_VALIDATED' : state === 'skip' ? 'SKIPPED' : code
    const durationMs = Date.now() - start
    trace.log('healing.end', { status, httpStatus, durationMs })
    const result = { ...metrics, state, status, httpStatus, summary: clean(summary), durationMs }
    writeFileSync('agent-trace.json', JSON.stringify({ ...result, events: trace.events }, null, 2))
    return { ...result, changes }
  }
  if (decide(report, completed, healing) !== 'heal') return finish('skip', 'Ineligible run')
  if (!['single', 'multi'].includes(metrics.agentMode))
    return finish('needs-human', 'Expected single or multi agentMode')
  if (typeof metrics.autoFix !== 'boolean') return finish('needs-human', 'Expected boolean autoFix')
  if (!repo.files.length || repo.files.length > 5)
    return finish(
      'needs-human',
      'Expected 1–5 changed application source files',
      [],
      'POLICY_REJECTED'
    )
  const directory = mkdtempSync(join(tmpdir(), 'ci-heal-'))
  let stage = 'POLICY_REJECTED'
  const failures = report.checks.filter((c) => c.status === 'failure')
  function candidate(summary) {
    stage = 'POLICY_REJECTED'
    const { changes, lines } = repo.validate()
    metrics.lines = lines
    if (!changes.length) return
    trace.log('patch.validated', { lines, files: changes.map((c) => c.path) })
    return finish('ready', summary, changes)
  }

  try {
    repo.checkFiles()
    const failed = failures.map((c) => c.id)
    // Let Pi address a failed automatic fix on the next CI run.
    if (!completed && metrics.autoFix && (failed.includes('format') || failed.includes('lint'))) {
      stage = 'INSTALL_FAILED'
      if (!pnpm('install', '--frozen-lockfile'))
        return finish('needs-human', 'Dependency installation failed', [], stage)
      trace.log('install.end', { durationMs: Date.now() - start })
      stage = 'POLICY_REJECTED'
      repo.checkFiles()
      if (repo.validate().changes.length)
        return finish('needs-human', 'Installation changed tracked files', [], stage)
      stage = 'AUTO_FIX_ERROR'
      trace.log('autofix.start')
      if (failed.includes('lint')) pnpm('exec', 'eslint', '--fix', ...repo.files)
      pnpm('exec', 'prettier', '--write', ...repo.files)
      if (failed.every((id) => id === 'format' || id === 'lint')) {
        const automatic = candidate('Automatic lint and formatting fixes')
        if (automatic) return automatic
      }
    }
    stage = 'CONFIG_ERROR'
    configure(directory, metrics)
    const healer = readFileSync(join(agents, 'healer.md'), 'utf8')
    async function run(role, input, turns, instruction) {
      const timeout = 300000 - (Date.now() - start)
      if (timeout <= 0) throw new RepairError('TIMEOUT', 'Healing time budget exhausted')
      const prompt =
        role === 'healer' ? [healer, instruction].filter(Boolean).join('\n') : instruction
      trace.log('session.start', { role, turns })
      return runPi(directory, input, metrics, timeout, trace, turns, prompt)
    }
    stage = 'INVALID_RESPONSE'
    trace.log('agent.start', { model: metrics.model, agentMode: metrics.agentMode })
    const begin = Date.now()
    let result
    try {
      result = await runWorkflow(
        metrics.agentMode,
        {
          failures,
          diff: repo.diff(),
          editable: repo.files,
          attempt: metrics.attempt,
          previousRepair: completed ? repo.lastRepair() : undefined,
        },
        metrics,
        run
      )
    } finally {
      metrics.agentMs = Date.now() - begin
      trace.log('agent.end', { durationMs: metrics.agentMs })
    }
    if (result.escalate) return finish('needs-human', result.escalate, [], 'ESCALATED')
    if (typeof result.summary !== 'string' || !result.summary.trim()) throw Error('Missing summary')
    metrics.diagnosis = {}
    for (const field of ['diagnosis', 'rootCause', 'solution', 'justification']) {
      if (typeof result[field] === 'string') metrics.diagnosis[field] = clean(result[field])
    }
    return (
      candidate(result.summary) ?? finish('needs-human', 'No changes to commit', [], 'NO_CHANGES')
    )
  } catch (error) {
    if (error instanceof RepairError)
      return finish('needs-human', error.message, [], error.code, error.httpStatus)
    if (error instanceof ConfigurationError) return finish('needs-human', error.message)
    const reason = {
      INVALID_RESPONSE: 'Pi did not return a valid repair response',
      POLICY_REJECTED: 'Source or patch failed validation',
      INSTALL_FAILED: 'Dependency installation interrupted',
      AUTO_FIX_ERROR: 'Automatic repair interrupted',
      CONFIG_ERROR: 'Could not configure Pi',
    }
    return finish('needs-human', reason[stage], [], stage)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

const report = readJSON('input/ci-report.json')
const { HEAD_SHA, BASE_SHA } = env
if (report.head !== HEAD_SHA || report.base !== BASE_SHA) throw Error('Stale CI report')
const result = await heal(report, source(checkout, BASE_SHA, HEAD_SHA))
writeFileSync('healing.json', JSON.stringify(result))
if (env.GITHUB_OUTPUT && result.state === 'ready')
  appendFileSync(env.GITHUB_OUTPUT, 'should_commit=true\n')
