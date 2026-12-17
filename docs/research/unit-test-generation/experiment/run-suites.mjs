import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bin, readJSON, root, run } from '../../../../.github/scripts/test-gen/common.mjs'
import { plant } from './bugs.mjs'

export const suites = join(import.meta.dirname, 'suites')
const core = join(root, 'packages/core')

// Runs every suite against a copy of packages/core/src with the given bugs.
// Returns suite name -> test name -> passed.
export function runSuites(selected) {
  const directory = mkdtempSync(join(tmpdir(), 'test-gen-score-'))
  try {
    cpSync(join(core, 'src'), join(directory, 'src'), {
      recursive: true,
      filter: (path) => !path.includes('__tests__'),
    })
    symlinkSync(join(core, 'node_modules'), join(directory, 'node_modules'))
    const search = join(directory, 'src/utils/search.ts')
    writeFileSync(search, plant(readFileSync(search, 'utf8'), selected))
    for (const file of readdirSync(suites)) {
      const name = file.replace('.ts', '')
      mkdirSync(join(directory, 'src/__tests__'), { recursive: true })
      cpSync(join(suites, file), join(directory, 'src/__tests__', name + '.test.ts'))
    }
    const out = join(directory, 'report.json')
    const args = ['run', '--root', directory, '--reporter=json', '--outputFile=' + out]
    const { output } = run(bin('vitest', core), args, { cwd: directory })
    let report
    try {
      report = readJSON(out)
    } catch {
      throw Error(output)
    }
    return new Map(
      report.testResults.map(({ name, assertionResults }) => [
        name.split('/').pop().replace('.test.ts', ''),
        new Map(assertionResults.map((t) => [t.fullName, t.status === 'passed'])),
      ])
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}
