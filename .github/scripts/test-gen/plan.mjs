// Finds units that need tests and writes one prompt per source file.
//
//   node .github/scripts/test-gen/plan.mjs --base origin/main   units changed since base
//   node .github/scripts/test-gen/plan.mjs --all                least covered units in the repo
//
// Options: --view spec|code, --out plan.json, --limit <files>
// Needs installed dependencies and `pnpm build`. Runs project tests, so it must
// not run in a job that holds secrets.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import ts from 'typescript'
import policy from '../repair-policy.cjs'
import { bin, config, readJSON, root, run } from './common.mjs'

const { values: options } = parseArgs({
  options: {
    base: { type: 'string', default: 'origin/main' },
    all: { type: 'boolean', default: false },
    view: { type: 'string', default: config.view },
    out: { type: 'string', default: 'plan.json' },
    limit: { type: 'string', default: String(config.maxTargets) },
  },
})
if (!['spec', 'code'].includes(options.view)) throw Error('--view must be spec or code')

const git = (...args) => {
  const result = run('git', args)
  if (!result.ok) throw Error(result.output)
  return result.stdout
}
const read = (path) => readFileSync(join(root, path), 'utf8')
const parse = (path) => ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true)
const overlaps = ([from, to], ranges) => ranges.some(([a, b]) => a <= to && from <= b)

function changedRanges(path) {
  const diff = git('diff', '--unified=0', '--no-ext-diff', options.base + '...HEAD', '--', path)
  return [...diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)]
    .map(([, start, count = '1']) => [Number(start), Number(start) + Number(count) - 1])
    .filter(([from, to]) => to >= from)
}

// A unit is what a test can call: an exported function or a public method.
function findUnits(path) {
  const file = parse(path)
  const line = (position) => file.getLineAndCharacterOfPosition(position).line + 1
  const has = (node, kind) => node.modifiers?.some((m) => m.kind === kind)
  const units = []
  const add = (name, node) =>
    units.push({ name, lines: [line(node.getStart()), line(node.getEnd())] })
  for (const node of file.statements) {
    if (!has(node, ts.SyntaxKind.ExportKeyword)) continue
    if (ts.isFunctionDeclaration(node)) add(node.name?.text ?? 'default', node)
    if (ts.isVariableStatement(node))
      for (const { name, initializer } of node.declarationList.declarations)
        if (
          initializer &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
        )
          add(name.getText(), node)
    if (ts.isClassDeclaration(node))
      for (const member of node.members)
        if (
          ts.isMethodDeclaration(member) &&
          !ts.isPrivateIdentifier(member.name) &&
          !has(member, ts.SyntaxKind.PrivateKeyword) &&
          !has(member, ts.SyntaxKind.ProtectedKeyword)
        )
          add(`${node.name?.text}.${member.name.getText()}`, member)
  }
  return units
}

function collectCoverage(directory) {
  const out = mkdtempSync(join(tmpdir(), 'test-gen-'))
  try {
    const result = run(
      bin('vitest', directory),
      [
        'run',
        '--coverage.enabled',
        '--coverage.provider=v8',
        '--coverage.reporter=json',
        '--coverage.include=src/**/*.{ts,tsx}',
        '--coverage.reportsDirectory=' + out,
      ],
      { cwd: directory }
    )
    if (!result.ok) throw Error(`Tests must pass before planning\n${result.output.slice(-4000)}`)
    return readJSON(join(out, 'coverage-final.json'))
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

// Statements and branches nobody executes within the given line ranges.
function countGaps(coverage, ranges) {
  const inside = ({ start, end }) => start.line && overlaps([start.line, end.line], ranges)
  const statements = Object.entries(coverage?.statementMap ?? {}).filter(([, s]) => inside(s))
  const branches = Object.entries(coverage?.branchMap ?? {}).filter(([, b]) => inside(b.loc))
  return {
    statements: statements.length,
    uncovered:
      statements.filter(([id]) => !coverage.s[id]).length +
      branches.flatMap(([id]) => coverage.b[id]).filter((hits) => !hits).length,
  }
}

const declare = (path) =>
  ts.transpileDeclaration(read(path), {
    fileName: path,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText

// Declarations of the relative imports, so the model knows the input types.
function declareImports(path, seen = new Set([path])) {
  const parts = []
  for (const { fileName } of ts.preProcessFile(read(path)).importedFiles) {
    if (!fileName.startsWith('.')) continue
    const stem = join(dirname(path), fileName).replace(/\.jsx?$/, '')
    const file = [stem + '.ts', stem + '.tsx', stem + '/index.ts'].find((p) => existsSync(p))
    if (!file || seen.has(file)) continue
    seen.add(file)
    parts.push(`// ${file}\n${declare(file)}`, ...declareImports(file, seen))
  }
  return parts
}

function testLocation(directory, path) {
  // Several index.ts in one package would share a test file.
  const source = basename(path).startsWith('index.')
    ? basename(dirname(path)) + '-' + basename(path)
    : basename(path)
  const name = source.replace(/\.tsx?$/, '.generated.test' + (path.endsWith('x') ? '.tsx' : '.ts'))
  const shared = join(directory, 'src/__tests__')
  return join(existsSync(shared) ? shared : dirname(path), name)
}

function styleExample(directory) {
  const tests = readdirSync(join(directory, 'src'), { recursive: true })
    .filter((p) => /(?<!\.generated)\.test\.tsx?$/.test(p))
    .map((p) => read(join(directory, 'src', p)))
    .sort((a, b) => a.length - b.length)
  return tests[0]?.split('\n').slice(0, 60).join('\n')
}

// What the change is supposed to do: the PR description and the docs it touches.
// A title alone does not count, it says too little to test against.
function readIntent() {
  const { PR_TITLE: title = '', PR_BODY: body = '' } = process.env
  const parts = body.trim() ? [`${title}\n\n${body}`.trim()] : []
  if (options.all) return parts
  const docs = git(
    'diff',
    '--name-only',
    '--diff-filter=AM',
    options.base + '...HEAD',
    '--',
    'docs/*.md'
  )
  for (const path of docs.split('\n').filter((p) => p && !p.startsWith('docs/research/'))) {
    const lines = read(path).split('\n')
    const text = changedRanges(path).map(([from, to]) => lines.slice(from - 1, to).join('\n'))
    parts.push(`From ${path}:\n\n${text.join('\n\n')}`)
  }
  return parts
}

function buildPrompt(target, intent) {
  const from = relative(dirname(target.testFile), target.source).replace(/\.tsx?$/, '')
  const path = from.startsWith('.') ? from : './' + from
  const extension = target.directory.endsWith('/ui') ? '' : '.js'
  const block = (text) => '```typescript\n' + text.trim() + '\n```'
  const sections = [
    `Write tests for ${target.units.map((u) => u.name).join(', ')} in ${target.source}.`,
    `The test file is ${target.testFile}. Import the module from '${path}${extension}'.`,
    '# Intended behavior',
    intent.join('\n\n') || 'Only the comments in the declarations below describe it.',
    '# Public declarations',
    block(declare(target.source)),
  ]
  if (options.view === 'code') sections.push('# Implementation', block(read(target.source)))
  const types = declareImports(target.source).join('\n').slice(0, 24000)
  if (types) sections.push('# Types it uses', block(types))
  const example = styleExample(target.directory)
  if (example) sections.push('# Test style in this package', block(example))
  return sections.join('\n\n') + '\n'
}

const sources = (
  options.all
    ? git('ls-files', 'packages/*/src/**')
    : git('diff', '--name-only', '--diff-filter=AM', options.base + '...HEAD')
)
  .split('\n')
  .filter(policy.eligible)

const coverage = new Map()
const targets = []
for (const source of sources) {
  const directory = source.split('/').slice(0, 2).join('/')
  const changed = options.all ? [[1, Infinity]] : changedRanges(source)
  const found = findUnits(source).filter((unit) => overlaps(unit.lines, changed))
  if (!found.length) continue
  if (!coverage.has(directory)) coverage.set(directory, collectCoverage(join(root, directory)))
  const file = coverage.get(directory)[resolve(root, source)]
  const units = found.map((unit) => ({ ...unit, ...countGaps(file, [unit.lines]) }))
  const { uncovered } = countGaps(file, changed)
  if (!uncovered) continue
  targets.push({
    source,
    directory,
    testFile: testLocation(directory, source),
    uncovered,
    units,
    mutate: options.all
      ? [relative(directory, source)]
      : changed.map(([a, b]) => `${relative(directory, source)}:${a}-${b}`),
  })
}

targets.sort((a, b) => b.uncovered - a.uncovered)
const intent = readIntent()
const selected = targets
  .slice(0, Number(options.limit))
  .map((target) => ({ ...target, prompt: buildPrompt(target, intent) }))
writeFileSync(
  options.out,
  JSON.stringify({ view: options.view, hasIntent: intent.length > 0, targets: selected }, null, 2)
)

console.log(
  `${targets.length} source files with gaps, ${selected.length} planned in ${options.out}`
)
for (const { source, uncovered, units } of targets)
  console.log(
    `${String(uncovered).padStart(4)} gaps  ${source}  ${units
      .filter((u) => u.uncovered)
      .map((u) => u.name)
      .join(', ')}`
  )
if (selected.length && !intent.length)
  console.log(
    'WARNING: no PR description and no changed docs. Tests can only describe what the code does now.'
  )
