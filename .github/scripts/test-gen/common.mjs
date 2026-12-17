import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const root = process.cwd()
export const readJSON = (path) => JSON.parse(readFileSync(path, 'utf8'))
export const config = readJSON(new URL('../../agents/test-gen.json', import.meta.url))
export const bin = (name, directory = root) => join(directory, 'node_modules/.bin', name)

// Project commands run code from the PR or from a model, so they never see the
// full environment.
export function run(command, args, { cwd = root, env = {}, timeout = 300000 } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CI: 'true', ...env },
  })
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? '',
    output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error?.message ?? ''}`,
  }
}
