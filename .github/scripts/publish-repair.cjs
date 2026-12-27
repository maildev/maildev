const { source, repairMessage, repairHistory, maxAttempts } = require('./repair-policy.cjs')
const { annotate } = require('./publish-ci-report.cjs')
const { readFileSync, existsSync } = require('node:fs')

async function createCommit(pr, changes, token) {
  const input = {
    branch: { repositoryNameWithOwner: pr.head.repo.full_name, branchName: pr.head.ref },
    expectedHeadOid: pr.head.sha,
    message: repairMessage(pr.head.sha),
    fileChanges: {
      additions: changes.map(({ path, content }) => ({
        path,
        contents: Buffer.from(content).toString('base64'),
      })),
    },
  }
  const query = `mutation($input: CreateCommitOnBranchInput!) {
    createCommitOnBranch(input: $input) { commit { oid } }
  }`
  const response = await fetch(process.env.GITHUB_GRAPHQL_URL, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables: { input } }),
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok || !(await response.json()).data?.createCommitOnBranch?.commit?.oid)
    throw Error('Commit rejected')
}

async function apply({ github, context, core }, result, repo) {
  const pr = context.payload.pull_request
  if (
    result.head !== pr.head.sha ||
    result.runId !== context.runId ||
    pr.head.repo.full_name !== pr.base.repo.full_name ||
    pr.head.ref === pr.base.ref
  )
    throw Error('Mismatched PR')
  if (result.state !== 'ready') return annotate({ github, context, result })
  if (!Array.isArray(result.changes)) throw Error('Missing repair changes')
  result.lines = repo.validate(result.changes).lines
  const token = process.env.HEAL_TOKEN
  if (!token) {
    const summary = 'Missing HEAL_TOKEN in the ci-apply environment'
    await annotate({
      github,
      context,
      result: { ...result, state: 'needs-human', status: 'PUBLISH_FAILED', summary },
    })
    return core.setFailed(summary)
  }
  if (!(await annotate({ github, context, result }))) return
  try {
    await createCommit(pr, result.changes, token)
  } catch {
    await annotate({
      github,
      context,
      result: {
        ...result,
        state: 'needs-human',
        status: 'PUBLISH_FAILED',
        summary: 'Could not create repair commit',
      },
    })
    core.setFailed('Could not create repair commit')
  }
}

module.exports = async function publish(args) {
  const pr = args.context.payload.pull_request
  const result = JSON.parse(readFileSync('input/healing.json', 'utf8'))
  if (existsSync('input/agent-trace.json')) {
    result.events = JSON.parse(readFileSync('input/agent-trace.json', 'utf8')).events
  }
  const healing = require('../healing.json')
  if (healing?.enabled !== true) return
  if (result.state === 'ready') {
    const completed = repairHistory('source', pr.head.sha).length
    if (result.attempt !== completed + 1 || completed >= maxAttempts(healing))
      throw Error('Invalid repair attempt')
  }
  return apply(args, result, source('source', pr.base.sha, pr.head.sha))
}
