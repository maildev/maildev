const { execFileSync } = require('node:child_process')
const { readFileSync, realpathSync, statSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

function eligible(path) {
  return (
    /^packages\/[\w-]+\/src\/(?:[\w-]+\/)*[\w.-]+\.tsx?$/.test(path) &&
    !/(?:^|\/)(__tests__|__mocks__|tests?|fixtures|mocks)\/|\.(test|spec|d)\.|\.config\./i.test(
      path
    )
  )
}

// Agents may also read tests and tooling configuration as evidence, but never edit them.
function readable(path) {
  return (
    /^packages\/[\w-]+\/(?:src|server)\/(?:[\w-]+\/)*[\w.-]+\.tsx?$/.test(path) ||
    /^(?:packages\/[\w-]+\/)?(?:package\.json|tsconfig[\w.-]*\.json|(?:vite|vitest|eslint)\.config\.[cm]?[jt]s)$/.test(
      path
    ) ||
    ['.prettierrc', '.prettierignore', 'turbo.json', 'pnpm-workspace.yaml'].includes(path)
  )
}

function listable(path) {
  return /^(?:\.|packages(?:\/[\w-]+(?:\/(?:src|server)(?:\/[\w-]+)*)?)?)$/.test(path)
}

function safePath(root, path, directory = false) {
  const file = join(root, path)
  const stat = statSync(file)
  if (
    realpathSync(file) !== file ||
    !(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)
  )
    throw Error('Unsupported source path')
  return file
}

function source(directory, base, head) {
  const root = realpathSync(directory)
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  if (git('rev-parse', 'HEAD').trim() !== head) throw Error('Wrong source revision')
  const diff = (...args) => git('diff', '--no-ext-diff', '--no-textconv', '--no-renames', ...args)
  const names = (...args) =>
    diff('--name-only', '-z', ...args)
      .split('\0')
      .filter(Boolean)
  const range = base + '...' + head
  const files = names('--diff-filter=AM', range).filter(eligible)
  function file(path) {
    if (!files.includes(path) || !git('ls-tree', head, '--', path).startsWith('100644 blob '))
      throw Error('Invalid path')
    return safePath(root, path)
  }

  // In Apply, reconstruct the proposal on a fresh checkout before measuring its diff.
  function validate(proposal) {
    if (proposal !== undefined) {
      if (!Array.isArray(proposal) || !proposal.length || proposal.length > 5)
        throw Error('Invalid proposal')
      for (const { path, content } of proposal) {
        if (typeof content !== 'string' || content.length > 150000) throw Error('Invalid content')
        writeFileSync(file(path), content)
      }
    }
    const paths = names(head)
    if (paths.length > 5 || (proposal && proposal.length !== paths.length))
      throw Error('Invalid file count')
    const changes = paths.map((path) => {
      const content = readFileSync(file(path), 'utf8')
      if (
        !content.trim() ||
        content.length > 150000 ||
        content.includes('\0') ||
        (proposal && !proposal.some((p) => p.path === path && p.content === content))
      )
        throw Error('Invalid content')
      return { path, content }
    })
    const patch = diff('--text', '--unified=0', head)
    const lines = diff('--numstat', head)
      .trim()
      .split('\n')
      .filter(Boolean)
      .reduce((sum, row) => {
        const [added, removed] = row.split('\t').map(Number)
        return sum + added + removed
      }, 0)
    if (
      !Number.isFinite(lines) ||
      (paths.length && lines < 1) ||
      lines > 100 ||
      /^\+.*(?:@ts-(?:ignore|nocheck|expect-error)|eslint-disable|prettier-ignore|istanbul ignore|\.skip\()/im.test(
        patch
      )
    )
      throw Error('Unsafe patch')
    return { changes, lines }
  }
  return {
    files,
    validate,
    checkFiles: () => files.forEach(file),
    lastRepair: () => diff(head + '^', head, '--', ...files).slice(0, 8000),
    // Call before Pi starts, while the checkout differs from head only by automatic fixes.
    automaticDiff: () => diff(head, '--', ...files).slice(0, 8000),
    diff: () => diff(range, '--', ...files).slice(0, 16000),
  }
}

const attemptLimit = 6

function maxAttempts({ maxAttempts = 1 }) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > attemptLimit)
    throw Error('maxAttempts must be an integer from 1 to ' + attemptLimit)
  return maxAttempts
}

// A repair counts only if its trailer identifies its sole, actual parent.
// Recompute the chain in each checkout. Reruns and edited comments cannot reset it.
function repairHistory(directory, head) {
  const log = execFileSync(
    'git',
    [
      '-C',
      directory,
      'log',
      '--first-parent',
      '-' + attemptLimit,
      '-z',
      '--format=%P%n%B',
      head,
      '--',
    ],
    { encoding: 'utf8' }
  )
  const repairs = []
  for (const entry of log.split('\0')) {
    const [parent, ...body] = entry.split('\n')
    if (!parent || parent.includes(' ')) break
    const message = repairMessage(parent)
    if (body.join('\n').trimEnd() !== message.headline + '\n\n' + message.body) break
    repairs.push(parent)
  }
  return repairs
}

function decide(report, completed, config) {
  if (completed && report.status === 'success') return 'self-healed'
  const stop = completed ? 'needs-human' : 'skip'
  if (report.status !== 'failure' || !report.internal || config.enabled !== true) return stop
  if (completed >= maxAttempts(config)) return stop
  const failed = report.checks.filter((c) => c.status === 'failure')
  if (!failed.length || report.checks.find((c) => c.id === 'install')?.status !== 'success')
    return stop
  return failed.every((c) => ['format', 'lint', 'typecheck', 'build', 'test'].includes(c.id))
    ? 'heal'
    : stop
}

function repairMessage(parent) {
  return { headline: 'fix(ci): repair failed checks', body: 'CI-Heal: ' + parent }
}

module.exports = {
  eligible,
  readable,
  listable,
  safePath,
  source,
  decide,
  repairMessage,
  repairHistory,
  maxAttempts,
}
