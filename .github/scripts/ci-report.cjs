const { escapeHtml, logRows } = require('./ci-logs.cjs')
const { env } = require('node:process')
const { setTimeout: sleep } = require('node:timers/promises')
const marker = '<!-- ci-pipeline-report -->'
const labels = {
  success: '✅ Passed',
  failure: '❌ Failed',
  skipped: '⏭️ Skipped',
  cancelled: '🚫 Cancelled',
}

function duration(start, end) {
  if (!start || !end) return '—'
  const seconds = Math.round((Date.parse(end) - Date.parse(start)) / 1000)
  if (seconds < 1) return '<1s'
  return seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
}

function render(job, report, status, sha, lastSetup) {
  const setupEnd = job.steps.findIndex((step) => step.name === lastSetup)
  if (setupEnd < 0) throw new Error('Missing setup boundary in GitHub job steps')
  const steps = job.steps.slice(setupEnd + 1).filter((step) => step.number < report.number)
  const passed = steps.filter((step) => step.conclusion === 'success').length
  const header = [
    marker,
    '### 🤖 CI Report',
    `**${labels[status]}** · \`${sha.slice(0, 7)}\` · ⏱️ ${duration(job.started_at, report.started_at)} · ${passed}/${steps.length} passed · [${job.name}](${job.html_url})`,
  ].join('\n')
  function sections(logs) {
    const rows = steps.map((step, i) => {
      const name = escapeHtml(step.name.replace(/[\r\n]+/g, ' '))
      const elapsed =
        step.conclusion === 'skipped' ? '—' : duration(step.started_at, step.completed_at)
      const icon = labels[step.conclusion]?.split(' ')[0] ?? '❔'
      return `<details>
<summary>${icon} <strong>${name}</strong> · ${escapeHtml(elapsed)}</summary>
<pre><code>${logs[i] ?? ''}</code></pre>
</details>`
    })
    return [header, ...rows].join('\n\n')
  }
  const budget = 64000 - sections([]).length
  return sections(logRows(steps, env.RUNNER_TEMP, budget))
}

module.exports = async function report({ github, context, status, lastSetup, reportStep }) {
  const { repo, runId } = context
  const pr = context.payload.pull_request
  const { issues, pulls, actions } = github.rest
  const issue = { ...repo, issue_number: pr.number }
  let body
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await sleep(2000)
    const { data } = await actions.listJobsForWorkflowRun({
      ...repo,
      run_id: runId,
      filter: 'latest',
    })
    const isReporting = (step) => step.status === 'in_progress' && step.name === reportStep
    const job = data.jobs.find((job) => job.steps?.some(isReporting))
    const report = job?.steps.find(isReporting)
    if (report) {
      body = render(job, report, status, pr.head.sha, lastSetup)
      break
    }
  }
  if (!body) throw new Error('GitHub did not return the current reporting step')
  const comments = await github.paginate(issues.listComments, { ...issue, per_page: 100 })
  const existing = comments.find(
    (c) => c.user?.login === 'github-actions[bot]' && c.body?.startsWith(marker)
  )
  if (existing?.body === body) return
  const { data: current } = await pulls.get({ ...repo, pull_number: pr.number })
  if (current.head.sha !== pr.head.sha || current.state === 'closed') return
  if (existing) {
    await issues.updateComment({ ...repo, comment_id: existing.id, body })
  } else {
    await issues.createComment({ ...issue, body })
  }
}
