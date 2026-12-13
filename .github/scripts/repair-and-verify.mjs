import { execFileSync, spawnSync } from 'node:child_process'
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
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { source, decide } from './repair-policy.cjs'
import { sanitize } from './format-ci-logs.cjs'

const env = process.env
// Keep the model key out of Git and project subprocesses. Only Pi receives it.
const apiKey = env.LLM_API_KEY
delete env.LLM_API_KEY
const checkout = realpathSync('source')
const maxCalls = 6 // Shared across all Pi sessions for one PR revision.
const agents = fileURLToPath(new URL('../agents/', import.meta.url))
const guard = fileURLToPath(new URL('./pi-tool-guard.mjs', import.meta.url))
const readJSON = (path) => JSON.parse(readFileSync(path, 'utf8'))

const healing = readJSON(join(agents, 'healing.json'))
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
function runPi(directory, input, metrics, timeout) {
  if (!apiKey) throw Error('Missing LLM_API_KEY')
  // Project-local Pi settings must never override the trusted agent configuration.
  if (lstatSync(join(checkout, '.pi'), { throwIfNoEntry: false }))
    throw Error('Project Pi settings forbidden')
  const turns = maxCalls - metrics.calls
  const output = execFileSync(
    'pi',
    [
      '--print',
      '--mode',
      'json',
      '--agent-dir',
      directory,
      '--system-prompt',
      readFileSync(join(agents, 'healer.md'), 'utf8'),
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
      encoding: 'utf8',
      timeout,
      killSignal: 'SIGKILL',
      input: JSON.stringify({ ...input, turns }),
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        HOME: directory,
        PATH: env.PATH,
        LLM_API_KEY: apiKey,
        CI_EDITABLE: JSON.stringify(input.editable),
        CI_TURNS: String(turns),
      },
    }
  )
  let last
  for (const line of output.trim().split('\n')) {
    const event = JSON.parse(line)
    if (event.type === 'message_end' && event.message.role === 'assistant') {
      last = event.message
      metrics.calls++
      metrics.tokens += last.usage.totalTokens
    }
  }
  if (last?.stopReason !== 'stop' || metrics.calls > maxCalls)
    throw Error('Incomplete agent response')
  return JSON.parse(
    last.content
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('')
  )
}

function pnpm(...args) {
  const result = spawnSync('pnpm', args, {
    cwd: checkout,
    env: { PATH: env.PATH, HOME: env.HOME, CI: 'true' },
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 8 * 1024 * 1024,
  })
  if (result.error || result.signal) throw Error('Project command interrupted')
  if (result.status === 0) return null
  return { check: args[0], log: sanitize(result.stdout + '\n' + result.stderr).slice(-4000) }
}

function heal(report, repo) {
  const start = Date.now()
  const metrics = {
    maxAttempts: Object.hasOwn(healing, 'maxAttempts') ? healing.maxAttempts : 1,
    autoFix: healing.autoFix ?? true,
    tokens: 0,
    calls: 0,
    attempts: 0,
    lines: 0,
    head: report.head,
    runId: report.runId,
  }
  const finish = (state, summary, changes = []) => ({
    ...metrics,
    state,
    summary: sanitize(String(summary)).slice(0, 500),
    changes,
    durationMs: Date.now() - start,
  })
  if (healing.enabled !== true || decide(report) !== 'heal') return finish('skip', 'Ineligible run')
  if (!['propose', 'apply'].includes(healing.mode))
    return finish('needs-human', 'Expected propose or apply for mode in healing.json')
  if (
    !Number.isInteger(metrics.maxAttempts) ||
    metrics.maxAttempts < 1 ||
    metrics.maxAttempts > maxCalls
  )
    return finish('needs-human', `maxAttempts must be an integer from 1 to ${maxCalls}`)
  if (typeof metrics.autoFix !== 'boolean') return finish('needs-human', 'Expected boolean autoFix')
  if (!repo.files.length || repo.files.length > 5)
    return finish('needs-human', 'Expected 1–5 changed application source files')
  const directory = mkdtempSync(join(tmpdir(), 'ci-heal-'))
  let stage = 'Installing PR dependencies'
  const failures = report.checks.filter((c) => c.status === 'failure')
  let failure
  function verify(summary) {
    stage = 'Patch validation'
    const { changes, lines } = repo.validate()
    metrics.lines = lines
    if (!changes.length) return
    stage = 'Patch verification'
    for (const check of ['format:check', 'lint', 'typecheck', 'build', 'test']) {
      failure = pnpm(check)
      if (failure) break
    }
    if (JSON.stringify(repo.validate().changes) !== JSON.stringify(changes))
      throw Error('Working tree changed during verification')
    if (!failure) return finish('verified', summary, changes)
  }

  try {
    if (pnpm('install', '--frozen-lockfile'))
      return finish('needs-human', 'Dependency installation failed')
    repo.checkFiles()
    if (repo.validate().changes.length)
      return finish('needs-human', 'Installation changed tracked files')
    const failed = failures.map((c) => c.id)
    if (metrics.autoFix && (failed.includes('format') || failed.includes('lint'))) {
      stage = 'Automatic fixes'
      if (failed.includes('lint')) pnpm('exec', 'eslint', '--fix', ...repo.files)
      pnpm('exec', 'prettier', '--write', ...repo.files)
      const verified = verify('Automatic lint and formatting fixes')
      if (verified) return verified
    }
    stage = 'Pi configuration'
    configure(directory, metrics)
    while (metrics.attempts < metrics.maxAttempts && metrics.calls < maxCalls) {
      const timeout = 300000 - (Date.now() - start)
      if (timeout <= 0) break
      stage = 'Pi agent session'
      metrics.attempts++
      const result = runPi(
        directory,
        { failures, diff: repo.diff(), editable: repo.files, failure },
        metrics,
        timeout
      )
      if (result.escalate) return finish('needs-human', result.escalate)
      if (!result.summary) throw Error('Missing summary')
      const verified = verify(result.summary)
      if (verified) return verified
    }
    return finish('needs-human', 'Repair budget exhausted')
  } catch (error) {
    if (error instanceof ConfigurationError) return finish('needs-human', error.message)
    return finish('needs-human', stage + ' failed')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

const report = readJSON('input/ci-report.json')
const { HEAD_SHA, BASE_SHA } = env
if (report.head !== HEAD_SHA || report.base !== BASE_SHA) throw Error('Stale CI report')
const result = heal(report, source(checkout, BASE_SHA, HEAD_SHA))
writeFileSync('healing.json', JSON.stringify(result))
if (env.GITHUB_OUTPUT && healing.mode === 'apply' && result.state === 'verified')
  appendFileSync(env.GITHUB_OUTPUT, 'should_commit=true\n')
