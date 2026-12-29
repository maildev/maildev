import { readable, listable } from './repair-policy.cjs'

export class RepairError extends Error {
  constructor(code, message, httpStatus) {
    super(message)
    this.code = code
    this.httpStatus = httpStatus
  }
}

// Never forward raw provider errors. They may echo headers, prompts or source code.
export function providerError(message) {
  const raw = String(message ?? '')
  const status =
    Number(
      raw.match(/^(?:Error:\s*)?(?:HTTP(?:\/\d\.\d)?\s+|status(?: code)?[: ]+)?([45]\d\d)\b/i)?.[1]
    ) || undefined
  const code =
    {
      401: 'AUTH_ERROR',
      403: 'AUTH_ERROR',
      429: 'RATE_LIMIT',
      408: 'TIMEOUT',
      504: 'TIMEOUT',
    }[status] ?? (!status && /timed? ?out|timeout|ETIMEDOUT/i.test(raw) ? 'TIMEOUT' : 'API_ERROR')
  return new RepairError(
    code,
    status ? `Model request failed (HTTP ${status})` : 'Model request failed',
    status
  )
}

// Pi's parallel and chain tools can return a successful process with unusable output.
// Check each child's final message, never a summary written by the orchestrator.
function diagnosed(result, name, metrics) {
  const last = result?.messages?.at(-1)
  if (
    result?.agent !== name ||
    result.agentSource !== 'user' ||
    result.status !== 'completed' ||
    result.exitCode !== 0 ||
    result.stopReason !== 'stop' ||
    result.model !== metrics.provider + '/' + metrics.model ||
    last?.role !== 'assistant' ||
    last.provider !== metrics.provider ||
    last.model !== metrics.model ||
    last.stopReason !== 'stop'
  )
    return false
  try {
    const data = messageJSON(last)
    return (
      data.status === 'diagnosed' &&
      ['rootCause', 'evidence', 'recommendation'].every(
        (key) => typeof data[key] === 'string' && data[key].trim()
      )
    )
  } catch {
    return false
  }
}

function messageText(message) {
  return message.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('')
}

// Small models often wrap the requested JSON in a Markdown fence.
function messageJSON(message) {
  return JSON.parse(messageText(message).replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''))
}

export function createTrace(metrics) {
  const events = []
  const log = (event, fields = {}) => {
    const entry = { at: new Date().toISOString(), attempt: metrics.attempt, event, ...fields }
    events.push(entry)
    console.log('[healing]', JSON.stringify(entry))
  }

  // Create a new listener per Pi process. Only allowlisted metadata leaves this function.
  function session() {
    const tools = new Map()
    const multi = metrics.agentMode === 'multi'
    let diagnosisTurn
    let started, last
    let toolFailed = false
    function accept(e) {
      const now = Date.now()
      const m = e.message
      if (
        e.type === 'turn_start' ||
        (e.type === 'message_start' && m?.role === 'assistant' && started == null)
      ) {
        started = now
        log('model.start', { call: metrics.calls + 1 })
      }
      if (e.type === 'message_end' && m?.role === 'assistant') {
        last = m
        metrics.calls++
        const fields = { call: metrics.calls, durationMs: started == null ? null : now - started }
        const usage = {}
        for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens']) {
          const n = m.usage?.[key]
          if (Number.isSafeInteger(n) && n >= 0) usage[key] = n
        }
        fields.usage = usage
        metrics.tokens += usage.totalTokens ?? 0
        const stop = ['stop', 'toolUse', 'length', 'error', 'aborted'].includes(m.stopReason)
          ? m.stopReason
          : 'unknown'
        if (stop === 'error') {
          const error = providerError(m.errorMessage)
          fields.status = error.code
          fields.httpStatus = error.httpStatus
        }
        log('model.end', { ...fields, stop })
        started = undefined
      }
      if (e.type === 'tool_execution_start') {
        const path = e.args?.path
        const tool = ['read', 'edit', 'ls', 'grep', 'subagent'].includes(e.toolName)
          ? e.toolName
          : 'other'
        const safe =
          typeof path === 'string' && path.length <= 240 && (readable(path) || listable(path))
        const fields = { tool, path: safe ? path : undefined, id: ++metrics.tools }
        if (tool === 'other' && /^[\w-]{1,40}$/.test(e.toolName)) fields.name = e.toolName
        let requested
        if (tool === 'subagent') {
          const args = e.args ?? {}
          const tasks = args.tasks?.length ? args.tasks : args.chain?.length ? args.chain : [args]
          requested = Array.isArray(tasks) ? tasks.map((t) => t?.agent) : []
        }
        tools.set(e.toolCallId, { started: now, fields, requested })
        log('tool.start', fields)
      }
      if (e.type === 'tool_execution_end') {
        const call = tools.get(e.toolCallId)
        tools.delete(e.toolCallId)
        if (e.isError) toolFailed = true
        let specialists, failure
        if (multi && (call?.requested || e.toolName === 'subagent')) {
          const details = e.result?.details
          const results = Array.isArray(details?.results) ? details.results : []
          specialists = results
            .filter((r) => r?.agentSource === 'user' && /^[\w-]{1,60}$/.test(r.agent))
            .map((r) => r.agent)
          if (
            // A request rejected before any specialist started may be corrected by the healer.
            results.length &&
            (e.isError ||
              details.isError ||
              results.length !== call?.requested?.length ||
              !results.every((r, i) => diagnosed(r, call.requested[i], metrics)))
          )
            failure = new RepairError(
              'SPECIALIST_FAILED',
              'A specialist did not return a usable diagnosis'
            )
          else if (results.length) diagnosisTurn ??= metrics.calls
        }
        // A sibling edit in the same model response cannot have considered the diagnosis.
        if (multi && call?.fields.tool === 'edit' && !e.isError && !(diagnosisTurn < metrics.calls))
          failure = new RepairError(
            'MISSING_DIAGNOSIS',
            'Multi-agent repair requires a prior diagnosis'
          )
        log('tool.end', {
          ...call?.fields,
          specialists,
          durationMs: call ? now - call.started : null,
          status: failure?.code ?? (e.isError ? 'TOOL_ERROR' : 'SUCCESS'),
        })
        if (failure) throw failure
      }
    }
    function result() {
      if (last?.stopReason === 'error') throw providerError(last.errorMessage)
      if (last?.stopReason === 'length')
        throw new RepairError('INVALID_RESPONSE', 'Model output truncated')
      if (last?.stopReason !== 'stop')
        throw new RepairError(
          toolFailed ? 'TOOL_ERROR' : 'INVALID_RESPONSE',
          'Incomplete model response'
        )
      const answer = messageJSON(last)
      if (multi && !answer.escalate && diagnosisTurn === undefined)
        throw new RepairError(
          'MISSING_DIAGNOSIS',
          'Multi-agent repair requires a specialist diagnosis'
        )
      return answer
    }
    return { accept, result }
  }
  return { events, log, session }
}
