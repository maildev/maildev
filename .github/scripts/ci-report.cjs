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
  const rows = []
  const setupEnd = job.steps.findIndex((step) => step.name === lastSetup)
  if (setupEnd < 0) throw new Error('Missing setup boundary in GitHub job steps')
  for (const step of job.steps.slice(setupEnd + 1)) {
    if (step.number >= report.number) break
    const name = step.name.replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ')
    const elapsed =
      step.conclusion === 'skipped' ? '—' : duration(step.started_at, step.completed_at)
    rows.push(`| ${name} | ${labels[step.conclusion] ?? step.conclusion ?? '—'} | ${elapsed} |`)
  }
  return [
    marker,
    '### CI Report',
    `**${labels[status]}** · \`${sha.slice(0, 7)}\` · ${duration(job.started_at, report.started_at)} · [${job.name}](${job.html_url})`,
    '',
    '| Step | Status | Duration |',
    '| --- | --- | ---: |',
    ...rows,
  ].join('\n')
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
