const { source, repairMessage } = require('./repair-policy.cjs')
const { annotate } = require('./publish-ci-report.cjs')
const { readFileSync } = require('node:fs')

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

async function apply({ github, context, core }, result, repo, mode) {
  const pr = context.payload.pull_request
  if (
    result.head !== pr.head.sha ||
    result.runId !== context.runId ||
    pr.head.repo.full_name !== pr.base.repo.full_name ||
    pr.head.ref === pr.base.ref
  )
    throw Error('Mismatched PR')
  if (result.state !== 'verified') return annotate({ github, context, result })
  if (!Array.isArray(result.changes)) throw Error('Missing proposal')
  result.lines = repo.validate(result.changes).lines
  if (mode === 'propose') {
    result.state = 'Verified proposal · see healing artifact'
    return annotate({ github, context, result })
  }
  if (mode !== 'apply') throw Error('Invalid healing mode')
  const token = process.env.HEAL_TOKEN
  if (!token) {
    const summary = 'Missing HEAL_TOKEN in the ci-apply environment'
    await annotate({ github, context, result: { ...result, state: 'needs-human', summary } })
    return core.setFailed(summary)
  }
  result.state = 'Verified · submitting for CI'
  if (!(await annotate({ github, context, result }))) return
  try {
    await createCommit(pr, result.changes, token)
  } catch {
    await annotate({
      github,
      context,
      result: { ...result, state: 'needs-human', summary: 'Could not create repair commit' },
    })
    core.setFailed('Could not create repair commit')
  }
}

module.exports = async function publish(args) {
  const pr = args.context.payload.pull_request
  const result = JSON.parse(readFileSync('input/healing.json', 'utf8'))
  const healing = require('../agents/healing.json')
  if (healing?.enabled !== true) return
  return apply(args, result, source('source', pr.base.sha, pr.head.sha), healing.mode)
}
