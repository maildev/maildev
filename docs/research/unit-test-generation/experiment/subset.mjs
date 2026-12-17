// Asks whether a suite can be cut down to the tests that mutation testing needs.
// Picks the smallest set (greedily) that catches the same mutants as all of
// spec-sonnet-1, then counts the planted bugs that the set still catches.
//
//   node docs/research/unit-test-generation/experiment/subset.mjs
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bin, readJSON, root, run } from '../../../../.github/scripts/test-gen/common.mjs'
import { bugs } from './bugs.mjs'
import { runSuites, suites } from './run-suites.mjs'

const suite = 'spec-sonnet-1'
const core = join(root, 'packages/core')
const testFile = 'src/__tests__/subset.generated.test.ts'
const scratch = mkdtempSync(join(tmpdir(), 'test-gen-subset-'))
let report
try {
  cpSync(join(suites, suite + '.ts'), join(core, testFile))
  const settings = join(scratch, 'stryker.json')
  writeFileSync(
    settings,
    JSON.stringify({
      testRunner: 'vitest',
      plugins: [join(root, 'node_modules/@stryker-mutator/vitest-runner/dist/src/index.js')],
      mutate: ['src/utils/search.ts'],
      testFiles: [testFile],
      disableBail: true,
      reporters: ['json'],
      jsonReporter: { fileName: join(scratch, 'mutation.json') },
      cleanTempDir: 'always',
    })
  )
  const result = run(bin('stryker'), ['run', settings], { cwd: core })
  if (!result.ok) throw Error(result.output.slice(-1500))
  report = readJSON(join(scratch, 'mutation.json'))
} finally {
  rmSync(join(core, testFile), { force: true })
  rmSync(scratch, { recursive: true, force: true })
}

const names = new Map(
  Object.values(report.testFiles).flatMap((f) => f.tests.map((t) => [t.id, t.name]))
)
let left = Object.values(report.files)
  .flatMap((file) => file.mutants)
  .filter((mutant) => mutant.status === 'Killed')
const mutants = left.length
const picked = new Set()
while (left.length) {
  const kills = new Map()
  for (const { killedBy } of left)
    for (const id of killedBy) kills.set(id, (kills.get(id) ?? 0) + 1)
  const [best] = [...kills].sort((a, b) => b[1] - a[1])[0]
  picked.add(names.get(best))
  left = left.filter(({ killedBy }) => !killedBy.includes(best))
}

const caught = bugs.filter((bug) =>
  [...runSuites([bug]).get(suite)].some(([test, passed]) => !passed && picked.has(test))
)
console.log(`${picked.size} of ${names.size} tests catch the same ${mutants} mutants.`)
console.log(
  `They catch ${caught.length} of ${bugs.length} bugs: ${caught.map((b) => b.id).join(', ')}.`
)
