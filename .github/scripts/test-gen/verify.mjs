// Decides whether a generated test file is worth a reviewer's time.
//
//   node .github/scripts/test-gen/verify.mjs --plan plan.json --candidates candidates.json
//
// Accepted files stay in the working tree. Tests that contradict the code are
// never repaired: they are removed from the file and reported, because either
// the test misreads the intent or the code has a bug. Runs generated code, so it
// must not run in a job that holds secrets.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { parseArgs, stripVTControlCharacters } from 'node:util'
import ts from 'typescript'
import { bin, config, readJSON, root, run } from './common.mjs'

const hidesFailures =
  /\.(?:only|skip|skipIf|runIf|todo|fails)\b|@ts-(?:ignore|nocheck|expect-error)|eslint-disable|prettier-ignore|toMatch(?:Inline)?Snapshot|\bretry\s*:/
const timeZones = ['UTC', 'America/Los_Angeles', 'Asia/Kolkata']

// Runs the file repeatedly in random order and counts passes per test.
function repeatTests(directory, file, runs, scratch) {
  const tests = new Map()
  for (let seed = 1; seed <= runs; seed++) {
    const out = join(scratch, `run-${seed}.json`)
    const result = run(
      bin('vitest', directory),
      [
        'run',
        file,
        '--reporter=json',
        '--outputFile=' + out,
        '--includeTaskLocation',
        '--sequence.shuffle.tests',
        '--sequence.seed=' + seed,
      ],
      { cwd: directory, env: { TZ: timeZones[seed % timeZones.length] } }
    )
    let report
    try {
      report = readJSON(out).testResults[0]
    } catch {
      throw Error('vitest did not finish: ' + result.output.slice(-1500))
    }
    if (!report?.assertionResults.length)
      throw Error('No tests ran: ' + (report?.message ?? '').slice(0, 1500))
    for (const { fullName, status, location, failureMessages } of report.assertionResults) {
      // Two tests can share a name, so the line is part of the key.
      const key = `${location?.line} ${fullName}`
      const test = tests.get(key) ?? { name: fullName, line: location?.line, passes: 0, fails: 0 }
      if (status === 'passed') test.passes++
      else {
        test.fails++
        test.message = failureMessages?.[0]?.split('\n')[0].slice(0, 400)
      }
      tests.set(key, test)
    }
  }
  return [...tests.values()]
}

// A mutant that crashes fails every test that reaches it, even one that checks
// nothing. Tests with only these matchers would pass the mutation check that way.
const weakMatchers = /^(?:toBeDefined|not\.(?:toBeUndefined|toBeNull))$/

function findTests(content) {
  const file = ts.createSourceFile('generated.tsx', content, ts.ScriptTarget.Latest, true)
  const line = (position) => file.getLineAndCharacterOfPosition(position).line + 1
  const found = []
  const visit = (node) => {
    const code = node.getText()
    if (!ts.isExpressionStatement(node) || !/^(?:it|test)\b/.test(code))
      return ts.forEachChild(node, visit)
    const matchers = [...code.matchAll(/\.((?:not\.)?to[A-Z]\w*)\(/g)].map((m) => m[1])
    found.push({
      name: node.expression.arguments?.[0]?.getText() ?? code.split('\n')[0],
      code,
      weak: matchers.length > 0 && matchers.every((m) => weakMatchers.test(m)),
      span: [node.getFullStart(), node.getEnd()],
      lines: [line(node.getStart()), line(node.getEnd())],
    })
  }
  visit(file)
  return found
}

const removeTests = (content, tests) =>
  tests.reduceRight(
    (text, { span: [start, end] }) => text.slice(0, start) + text.slice(end),
    content
  )

// Removing a test can leave a helper or import that nothing uses, which fails typecheck.
function removeUnused(path, directory) {
  const { config } = ts.readConfigFile(join(directory, 'tsconfig.json'), ts.sys.readFile)
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, directory)
  let version = 0
  const service = ts.createLanguageService({
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
    getCompilationSettings: () => options,
    getCurrentDirectory: () => directory,
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    getScriptFileNames: () => [path],
    getScriptVersion: (name) => (name === path ? String(version) : '0'),
    getScriptSnapshot: (name) =>
      existsSync(name) ? ts.ScriptSnapshot.fromString(readFileSync(name, 'utf8')) : undefined,
  })
  const scope = { type: 'file', fileName: path }
  const findUnused = () =>
    ['unusedIdentifier_delete', 'unusedIdentifier_deleteImports']
      .map((fix) => service.getCombinedCodeFix(scope, fix, {}, {}).changes[0])
      .find(Boolean)
  // A helper can be the only user of another one, so repeat until nothing is left.
  for (let change; version < 20 && (change = findUnused()); version++) {
    const content = change.textChanges.reduceRight(
      (text, { span, newText }) =>
        text.slice(0, span.start) + newText + text.slice(span.start + span.length),
      readFileSync(path, 'utf8')
    )
    writeFileSync(path, content)
  }
}

// Instrumented code is slower, so tests that assert on elapsed time would fail.
const listTests = (directory) =>
  readdirSync(join(directory, 'src'), { recursive: true })
    .filter((path) => /\.test\.tsx?$/.test(path) && !config.timingTests.includes(basename(path)))
    .map((path) => join('src', path))

function mutate(directory, target, scratch) {
  const out = join(scratch, 'mutation.json')
  const settings = join(scratch, 'stryker.json')
  writeFileSync(
    settings,
    JSON.stringify({
      testRunner: 'vitest',
      plugins: [join(root, 'node_modules/@stryker-mutator/vitest-runner/dist/src/index.js')],
      mutate: target.mutate,
      testFiles: listTests(directory),
      disableBail: true,
      reporters: ['json'],
      jsonReporter: { fileName: out },
      cleanTempDir: 'always',
    })
  )
  const result = run(bin('stryker'), ['run', settings], { cwd: directory, timeout: 900000 })
  if (!result.ok) {
    const error = Error(
      'Stryker failed: ' + /ERROR[\s\S]{0,800}/.exec(stripVTControlCharacters(result.output))
    )
    // Stryker first runs the tests that import the changed code, without any mutant.
    error.brokeSuite = result.output.includes('failed tests in the initial test run')
    throw error
  }
  const report = readJSON(out)
  const generated = relative(directory, join(root, target.testFile))
  const own = new Map()
  for (const [file, { tests }] of Object.entries(report.testFiles))
    if (file === generated) for (const { id, name } of tests) own.set(id, name)
  const mutants = Object.values(report.files)
    .flatMap((file) => file.mutants)
    .filter((m) => ['Killed', 'Timeout', 'Survived', 'NoCoverage'].includes(m.status))
  const killers = (m) => m.killedBy ?? []
  const detected = mutants.filter((m) => m.status === 'Killed' || m.status === 'Timeout')
  const added = detected.filter((m) => killers(m).length && killers(m).every((id) => own.has(id)))
  const useful = new Set(detected.flatMap(killers))
  return {
    total: mutants.length,
    before: detected.length - added.length,
    after: detected.length,
    idle: [...own].filter(([id]) => !useful.has(id)).map(([, name]) => name),
    survivors: mutants
      .filter((m) => !detected.includes(m))
      .map((m) => ({ line: m.location.start.line, mutator: m.mutatorName, to: m.replacement })),
  }
}

export function verify(target, candidate, { runs = config.runs } = {}) {
  if (
    candidate.testFile !== target?.testFile ||
    !/\.generated\.test\.tsx?$/.test(candidate.testFile)
  )
    return {
      status: 'rejected',
      reason: 'Unexpected test file path',
      testFile: candidate.testFile,
      disputed: [],
      flaky: [],
      weak: [],
    }
  const directory = join(root, target.directory)
  const path = join(root, target.testFile)
  const previous = existsSync(path) ? readFileSync(path) : undefined
  const scratch = mkdtempSync(join(tmpdir(), 'test-gen-'))
  const verdict = {
    testFile: target.testFile,
    model: candidate.model,
    disputed: [],
    flaky: [],
    weak: [],
  }
  const finish = (status, reason) => {
    if (status === 'rejected') {
      if (previous) writeFileSync(path, previous)
      else rmSync(path, { force: true })
    }
    rmSync(scratch, { recursive: true, force: true })
    return { status, reason, ...verdict }
  }
  const check = (name, command, args, cwd = root) => {
    const result = run(command, args, { cwd })
    if (!result.ok) throw Error(`${name} failed: ${result.output.trim().slice(0, 1500)}`)
  }

  if (candidate.error) return finish('rejected', candidate.error)
  const forbidden = hidesFailures.exec(candidate.content)?.[0]
  if (forbidden) return finish('rejected', `Forbidden in generated tests: ${forbidden}`)

  try {
    writeFileSync(path, candidate.content)
    check('prettier', bin('prettier'), ['--write', path])
    check('typecheck', bin('tsc'), ['--noEmit', '-p', directory])
    check('eslint', bin('eslint'), [path])

    const tests = repeatTests(directory, relative(directory, path), runs, scratch)
    verdict.written = tests.length
    const unstable = tests.filter((t) => t.fails)
    const written = findTests(readFileSync(path, 'utf8'))
    const at = (line) => written.find(({ lines: [from, to] }) => from <= line && line <= to)
    for (const { name, line, message, passes } of unstable)
      verdict[passes ? 'flaky' : 'disputed'].push({ name, message, code: at(line)?.code })
    const unwanted = new Set(unstable.map((t) => at(t.line)))
    for (const found of written)
      if (found.weak && !unwanted.has(found)) {
        unwanted.add(found)
        verdict.weak.push({ name: found.name, code: found.code })
      }
    if (unwanted.has(undefined)) return finish('rejected', 'Could not locate a failing test')
    const kept = tests.filter((t) => !unwanted.has(at(t.line)))
    verdict.tests = kept.length
    if (!kept.length) return finish('rejected', 'No stable test with a real assertion left')
    if (unwanted.size) {
      const removed = written.filter((found) => unwanted.has(found))
      writeFileSync(path, removeTests(readFileSync(path, 'utf8'), removed))
      removeUnused(path, directory)
      check('prettier', bin('prettier'), ['--write', path])
      check('typecheck after removing tests', bin('tsc'), ['--noEmit', '-p', directory])
      check('eslint after removing tests', bin('eslint'), [path])
    }

    verdict.mutation = mutate(directory, target, scratch)
    verdict.suite = 'passed'
    const { before, after } = verdict.mutation
    if (after === before) return finish('rejected', 'Catches no fault the existing tests miss')
    return finish('accepted', `Catches ${after - before} faults the existing tests miss`)
  } catch (error) {
    if (error.brokeSuite) verdict.suite = 'failed'
    return finish('rejected', error.message)
  }
}

export function summarize(verdicts, { hasIntent = true } = {}) {
  const lines = ['## Generated tests', '']
  if (!hasIntent)
    lines.push(
      '> [!WARNING]',
      '> This change has no description and no docs. These tests only describe what the code does now, so they cannot reveal a bug in it.',
      ''
    )
  for (const v of verdicts) {
    lines.push(
      `### ${v.status === 'accepted' ? '✅' : '❌'} \`${v.testFile}\``,
      '',
      `${v.reason}.`,
      ''
    )
    if (v.mutation) {
      const { total, before, after, idle, survivors } = v.mutation
      lines.push(
        `${v.tests} tests kept. Mutants caught: ${before} of ${total} before, ${after} of ${total} after.`,
        ''
      )
      if (idle.length) lines.push(`Tests that catch no mutant: ${idle.join('; ')}.`, '')
      if (survivors.length)
        lines.push(
          `Uncaught mutants on lines ${[...new Set(survivors.map((s) => s.line))].join(', ')}.`,
          ''
        )
    }
    for (const [title, tests] of [
      [
        'Disputed: the test follows the docs and the code disagrees. Check which one is right.',
        v.disputed,
      ],
      ['Removed as flaky', v.flaky],
      ['Removed because they assert nothing specific', v.weak],
    ])
      if (tests.length)
        lines.push(
          `**${title}**`,
          '',
          ...tests.flatMap((t) => [
            `- ${t.name}`,
            '',
            '````typescript',
            t.code ?? '',
            '````',
            '',
            ...(t.message ? [`  \`${t.message}\``, ''] : []),
          ])
        )
  }
  return lines.join('\n')
}

if (import.meta.filename === process.argv[1]) {
  const { values: options } = parseArgs({
    options: {
      plan: { type: 'string', default: 'plan.json' },
      candidates: { type: 'string', default: 'candidates.json' },
      out: { type: 'string', default: 'verdict.json' },
      summary: { type: 'string', default: 'verdict.md' },
    },
  })
  const plan = readJSON(options.plan)
  const verdicts = readJSON(options.candidates).map((candidate) =>
    verify(
      plan.targets.find((t) => t.testFile === candidate.testFile),
      candidate
    )
  )
  writeFileSync(options.out, JSON.stringify(verdicts, null, 2))
  writeFileSync(options.summary, summarize(verdicts, plan))
  console.log(summarize(verdicts, plan))
}
