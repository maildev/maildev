const { escapeHtml, readLog, formatLog } = require('./format-ci-logs.cjs')
const { env } = require('node:process')
const { writeFileSync } = require('node:fs')
const { decide, repairMessage } = require('./repair-policy.cjs')
const marker = '<!-- ci-pipeline-report -->'
const labels = {
  success: '✅ Passed',
  failure: '❌ Failed',
  skipped: '⏭️ Skipped',
  cancelled: '🚫 Cancelled',
}

const names = {
  install: 'Install dependencies',
  format: 'Check formatting',
  lint: 'Run linter',
  typecheck: 'Type check',
  build: 'Build packages',
  test: 'Run tests',
}

function render(steps, status, sha, url) {
  const sections = []
  const checks = []
  for (const [id, step] of Object.entries(steps)) {
    const { outcome, outputs = {} } = step
    if (!Object.hasOwn(names, id) && outcome !== 'failure') continue
    const name = names[id] || id
    const durationMs = outputs.durationMs ? Number(outputs.durationMs) : null
    const elapsed = durationMs == null ? '—' : (durationMs / 1000).toFixed(1) + 's'
    const failed = outcome === 'failure'
    const log = outcome === 'skipped' ? '' : readLog(outputs.log)
    checks.push({
      id,
      name,
      status: outcome,
      durationMs,
      log: failed ? log.slice(-6000) : undefined,
    })
    sections.push(`<details>
<summary>${labels[outcome]} · <strong>${escapeHtml(name)}</strong> · ${elapsed}</summary>
<pre><code>${formatLog(log, failed)}</code></pre>
</details>`)
  }
  const passed = checks.filter((c) => c.status === 'success').length
  const seconds = checks.reduce((sum, c) => sum + c.durationMs, 0) / 1000
  const header = `${marker}
### 🤖 CI Report
**${labels[status]}** · \`${sha.slice(0, 7)}\` · ⏱️ ${seconds.toFixed(1)}s in checks · ${passed}/${checks.length} passed · [Workflow run](${url})`
  return { checks, body: [header, ...sections].join('\n\n') }
}

module.exports = async function report({ github, context, status, core }) {
  const { repo, runId } = context
  const pr = context.payload.pull_request
  const url = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${runId}`
  const result = render(JSON.parse(env.CI_STEPS), status, pr.head.sha, url)
  const internal = pr.head.repo?.full_name === pr.base.repo.full_name && pr.user.type !== 'Bot'
  const { data: commit } = await github.rest.repos.getCommit({ ...repo, ref: pr.head.sha })
  const parent = commit.parents[0]?.sha
  // A PAT commit has a human author. This marker only stops retries and labels the result.
  const { headline, body: trailer } = repairMessage(parent)
  const previousFix = Boolean(
    parent &&
    commit.parents.length === 1 &&
    commit.commit.message.trimEnd() === headline + '\n\n' + trailer
  )
  const data = {
    runId,
    pr: pr.number,
    head: pr.head.sha,
    base: pr.base.sha,
    tested: context.sha,
    internal,
    previousFix,
    status,
    checks: result.checks,
  }
  data.decision = decide(data)
  if (data.decision === 'heal') {
    // A PR must not opt itself into healing. The first rollout has no base config yet.
    try {
      const { data: file } = await github.rest.repos.getContent({
        ...repo,
        ref: pr.base.sha,
        path: '.github/agents/healing.json',
      })
      const config = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'))
      if (config.enabled !== true) data.decision = 'skip'
    } catch {
      data.decision = 'skip'
      core.warning('Healing disabled because the base configuration could not be read.')
    }
  }
  writeFileSync(env.RUNNER_TEMP + '/ci-report.json', JSON.stringify(data))
  core.setOutput('decision', data.decision)
  if (pr.head.repo?.full_name !== pr.base.repo.full_name) return
  return publish(github, context, data.decision, (previous) => {
    if (!previousFix) return result.body
    const history =
      previous
        .split('<!-- healing -->')[1]
        ?.split('**Verification**')[0]
        .trimEnd()
        .slice(0, 2000) || ''
    return (
      result.body + '\n\n<!-- healing -->' + history + '\n\n**Verification** · ' + data.decision
    )
  })
}

async function publish(github, context, state, renderBody) {
  const { repo } = context
  const pr = context.payload.pull_request
  const issue = { ...repo, issue_number: pr.number }
  const { issues, pulls } = github.rest
  const comments = await github.paginate(issues.listComments, { ...issue, per_page: 100 })
  const existing = comments.find(
    (c) => c.user?.login === 'github-actions[bot]' && c.body?.startsWith(marker)
  )
  const { data: current } = await pulls.get({ ...repo, pull_number: pr.number })
  if (current.head.sha !== pr.head.sha || current.state !== 'open') return false
  await updateLabels(issues, issue, current, state)
  const body = renderBody(existing?.body || marker)
  if (body.length > 65000) throw Error('CI report exceeds comment budget')
  if (existing?.body === body) return true
  if (existing) {
    await issues.updateComment({ ...repo, comment_id: existing.id, body })
  } else {
    await issues.createComment({ ...issue, body })
  }
  return true
}

async function updateLabels(issues, issue, current, state) {
  for (const name of ['self-healed', 'needs-human']) {
    const present = current.labels.some((l) => l.name === name)
    if (present && name !== state) await issues.removeLabel({ ...issue, name })
    if (!present && name === state) await issues.addLabels({ ...issue, labels: [name] })
  }
}

module.exports.annotate = async function ({ github, context, result }) {
  const details = [
    result.state,
    result.summary,
    result.autoFix ? 'Auto-fix enabled' : 'Auto-fix disabled',
    ...(result.model
      ? [result.model, 'Thinking ' + result.thinking, result.calls + ' model calls']
      : []),
    result.attempts + '/' + result.maxAttempts + ' Pi attempts',
    result.tokens + ' tokens',
    result.durationMs + ' ms',
    result.lines + ' changed lines',
  ].join(' · ')
  return publish(github, context, result.state, (previous) => {
    const header = previous.split('<!-- healing -->')[0].trimEnd()
    return (
      header +
      '\n\n<!-- healing -->\n### 🔧 Self-Healing\n<pre>' +
      escapeHtml(details.replace(/[\r\n]/g, ' ').slice(0, 800)) +
      '</pre>'
    )
  })
}
