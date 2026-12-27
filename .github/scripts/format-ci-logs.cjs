const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { stripVTControlCharacters } = require('node:util')

function escapeHtml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function sanitize(raw) {
  // tee sees the original stream before the Actions runner masks secrets.
  if (raw.includes('::add-mask::')) return 'Log withheld because it contains a masking command.'
  const clean = stripVTControlCharacters(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '***')
    .replace(/\b(?:gh[pousr]_|github_pat_|npm_)[\w-]{20,}/g, '***')
    .replace(/(https?:\/\/)[^\s/]+@/gi, '$1***@')
    .replace(
      /((?:authorization|password|token|secret|api[_-]?key|cookie)["']?\s*[:=]\s*).*/gi,
      '$1***'
    )
    .trimEnd()
  return clean || 'No output.'
}

function readLog(name) {
  if (/^ci-log\.[a-zA-Z0-9]{8}$/.test(name)) {
    try {
      return sanitize(readFileSync(join(process.env.RUNNER_TEMP, name), 'utf8'))
    } catch {
      // The command can still run when capture is unavailable.
    }
  }
  return 'No log captured. See the linked run.'
}

// Turbo interleaves other packages' output with the failed task. Its summary names the
// failed tasks, so keep only their blocks. Other logs are returned unchanged.
function failedOutput(log, limit = 6000) {
  const summary = [...log.matchAll(/^Failed:\s+(.+)$/gm)].at(-1)?.[1] ?? ''
  const tasks = summary.split(',').map((task) => task.trim().replace('#', ':'))
  const blocks = new Map()
  let block
  for (const line of log.split('\n')) {
    const task = line.replace('::group::', '').trim()
    if (task && tasks.includes(task)) blocks.set(task, (block = []))
    else if (/^::(?:group|endgroup|error)::/.test(line)) block = undefined
    block?.push(line)
  }
  if (!blocks.size) return log
  const share = Math.floor(limit / blocks.size) - 1
  return Array.from(blocks.values(), (lines) => lines.join('\n').trim().slice(-share)).join('\n')
}

function formatLog(log, failed) {
  const text = escapeHtml(log).replaceAll('\n', '&#10;')
  const limit = failed ? 8000 : 1000
  if (text.length <= limit) return text
  const prefix = '… [truncated]&#10;'
  return prefix + text.slice(prefix.length - limit)
}

module.exports = { escapeHtml, readLog, failedOutput, formatLog, sanitize }
