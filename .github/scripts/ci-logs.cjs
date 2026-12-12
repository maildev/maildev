const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { stripVTControlCharacters } = require('node:util')

function escapeHtml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function output(step, temp) {
  if (step.conclusion === 'skipped') return 'Step skipped.'
  const key = createHash('sha256').update(step.name).digest('hex')
  let raw
  try {
    raw = readFileSync(join(temp, 'ci-logs', key + '.log'), 'utf8')
  } catch {
    return 'No log captured. See the linked job.'
  }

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

function encode(text) {
  // Literal blank lines end a raw HTML block in GitHub Markdown.
  return escapeHtml(text).replaceAll('\n', '&#10;')
}

function fit(text, limit) {
  const size = (value) => encode(value).length
  if (size(text) <= limit) return text
  const note = '\n… [truncated — full log in linked job] …\n'
  let length = Math.max(0, limit - size(note))
  while (length > 0) {
    const head = Math.floor(length / 4)
    const result = text.slice(0, head) + note + text.slice(head - length)
    if (size(result) <= limit) return result
    length = Math.floor(length * 0.85)
  }
  return '…'
}

function logRows(steps, temp, budget) {
  const logs = steps.map((step) => output(step, temp))
  const sizes = logs.map((log) => encode(log).length)
  const weights = steps.map((step) => (step.conclusion === 'failure' ? 4 : 1))
  let remaining = weights.reduce((sum, weight) => sum + weight, 0)
  const rows = []
  // Allocate short logs first and distribute unused space among larger logs.
  const order = steps.map((_, i) => i).sort((a, b) => sizes[a] / weights[a] - sizes[b] / weights[b])
  for (const i of order) {
    const text = fit(logs[i], Math.floor((budget * weights[i]) / remaining))
    rows[i] = encode(text)
    budget -= rows[i].length
    remaining -= weights[i]
  }
  return rows
}

module.exports = { escapeHtml, logRows }
