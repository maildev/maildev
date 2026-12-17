// Scores the generated suites against the correct search.ts and every planted bug.
//
//   node docs/research/unit-test-generation/experiment/score.mjs          catches and wrong tests
//   node docs/research/unit-test-generation/experiment/score.mjs --gate   also runs the gate per suite
//
// Works on copies of packages/core/src, so the working tree stays untouched.
// --gate puts each suite in the place of search.generated.test.ts and restores it at the end.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { verify } from '../../../../.github/scripts/test-gen/verify.mjs'
import { bugs } from './bugs.mjs'
import { runSuites, suites } from './run-suites.mjs'

const names = readdirSync(suites).map((file) => file.replace('.ts', ''))
const correct = runSuites([])
const buggy = runSuites(bugs)
const single = new Map(bugs.map((bug) => [bug.id, runSuites([bug])]))
const results = names.map((name) => {
  const [view, model] = name.split('-')
  const tests = [...correct.get(name)]
  const right = tests.filter(([, passed]) => passed).map(([test]) => test)
  const wrong = tests.filter(([, passed]) => !passed).map(([test]) => test)
  return {
    name,
    view,
    model,
    tests: tests.length,
    wrong,
    disputedOnBuggyCode: right.filter((test) => !buggy.get(name).get(test)).length,
    approvesBug: wrong.filter((test) => buggy.get(name).get(test)),
    caught: bugs
      .map((bug) => bug.id)
      .filter((id) => right.some((test) => !single.get(id).get(name).get(test))),
  }
})
if (process.argv.includes('--gate')) {
  const target = {
    directory: 'packages/core',
    // The committed suite must not count as an existing test, so its place is reused.
    testFile: 'packages/core/src/__tests__/search.generated.test.ts',
    mutate: ['src/utils/search.ts'],
  }
  const committed = readFileSync(target.testFile, 'utf8')
  try {
    for (const result of results) {
      const content = readFileSync(join(suites, result.name + '.ts'), 'utf8')
      const verdict = verify(target, { testFile: target.testFile, content })
      const { status, reason, tests, mutation, disputed, flaky, weak } = verdict
      result.gate = {
        status,
        reason,
        kept: tests,
        disputed: disputed.length,
        flaky: flaky.length,
        weak: weak.length,
        mutants: mutation && {
          total: mutation.total,
          before: mutation.before,
          after: mutation.after,
        },
      }
    }
  } finally {
    writeFileSync(target.testFile, committed)
  }
}
writeFileSync(join(import.meta.dirname, 'results.json'), JSON.stringify(results, null, 2) + '\n')
console.table(
  results.map(({ name, tests, wrong, approvesBug, disputedOnBuggyCode, caught, gate }) => ({
    name,
    tests,
    wrong: wrong.length,
    disputed: disputedOnBuggyCode,
    approvesBug: approvesBug.length,
    caught: `${caught.length}/${bugs.length}`,
    ...(gate && {
      gate: gate.status,
      mutants:
        gate.mutants && `${gate.mutants.before} -> ${gate.mutants.after} of ${gate.mutants.total}`,
    }),
  }))
)
