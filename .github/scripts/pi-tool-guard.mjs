import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import policy from './repair-policy.cjs'

export default function guard(pi, specialists) {
  const editable = new Set(JSON.parse(process.env.CI_EDITABLE))
  const directory = process.env.CI_BUDGET
  // Only the process launched directly by the trusted controller can edit or delegate.
  const child = process.ppid !== Number(process.env.CI_CONTROLLER_PID)
  const multi = !child && process.env.CI_AGENT_MODE === 'multi'
  // Leave the last two requests for the healer to edit and report.
  const limit = Number(process.env.CI_TURNS) - (child ? 2 : 0)
  let slot = 0
  // Require a tool call in the healer's first request, after the reminder and after a blocked edit.
  let act = !child
  let advised = false
  let consulted = false
  // Atomic claims share the attempt limit across parallel Pi processes.
  pi.on('turn_start', (_, ctx) => {
    if (ctx.model?.provider + '/' + ctx.model?.id !== process.env.CI_MODEL) {
      ctx.abort()
      return
    }
    while (++slot <= limit) {
      try {
        mkdirSync(join(directory, 'turn-' + slot))
        return
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
    }
    writeFileSync(join(directory, 'exhausted'), '')
    ctx.abort()
  })
  if (child)
    pi.on('message_end', ({ message }) => {
      if (message.role !== 'assistant' || slot > limit) return
      writeFileSync(
        join(directory, 'usage-' + slot),
        JSON.stringify({
          role: 'specialist',
          tokens: message.usage?.totalTokens ?? 0,
          tools: message.content.filter((part) => part.type === 'toolCall').length,
        })
      )
    })
  else {
    // Small models sometimes describe a repair without making it. Remind the healer once.
    let answer
    let settled = false
    let edited = false
    let unknown = 0
    // It can also answer from the diff alone, so its first request needs a tool call.
    // After an edit, stop it from calling tools it does not have or using up its last request.
    pi.on('before_provider_request', ({ payload }) => {
      if (edited && (unknown > 1 || slot === limit)) return { ...payload, tool_choice: 'none' }
      if (!act) return
      act = false
      return { ...payload, tool_choice: 'required' }
    })
    pi.on('message_end', ({ message }) => {
      if (message.role === 'assistant') answer = message
    })
    pi.on('tool_result', ({ toolName, isError, details }) => {
      if (toolName === 'edit' && !isError) settled = edited = true
      if (toolName === 'subagent' && !isError && details?.results?.length) advised = true
    })
    pi.on('tool_execution_end', ({ toolName }) => {
      if (edited && !pi.getActiveTools().includes(toolName)) unknown++
    })
    // An edit in the same response as the consultation cannot have considered the diagnosis.
    pi.on('turn_start', () => {
      consulted = advised
    })
    pi.on('agent_before_settle', ({ entries }) => {
      const text = answer?.content.map((part) => part.text ?? '').join('')
      if (settled || slot >= limit || answer?.stopReason !== 'stop' || text.includes('"escalate"'))
        return
      settled = act = true
      const content =
        'You have not edited any file, so nothing was repaired. Follow your instructions and make ' +
        'the change with the edit tool, then return the JSON. If automaticDiff already fixes every ' +
        'failure, return the JSON again. If no safe repair exists, return {"escalate":"short reason"}.'
      const reminder = {
        type: 'custom_message',
        customType: 'ci-reminder',
        content,
        display: false,
      }
      return { entries: [...entries, reminder], continue: true }
    })
  }
  pi.on('tool_call', ({ toolName, input }) => {
    if (toolName === 'subagent') {
      const tasks = [...(input.tasks ?? []), ...(input.chain ?? [])]
      if (input.agent) tasks.push(input)
      if (
        !multi ||
        (input.agentScope ?? 'user') !== 'user' ||
        input.cwd !== undefined ||
        !tasks.length ||
        tasks.some((t) => t.cwd !== undefined || !specialists.has(t.agent) || !t.task?.trim())
      )
        return { block: true, reason: 'Only trusted agents in the current checkout are allowed.' }
      return
    }
    const path = input.path ?? '.'
    const blocked = { block: true, reason: 'Use relative source paths and edit only listed files.' }
    if (typeof path !== 'string') return blocked
    const list = ['ls', 'grep'].includes(toolName) && policy.listable(path)
    const file = ['read', 'grep'].includes(toolName) && policy.readable(path)
    const edit = toolName === 'edit' && !child && policy.eligible(path) && editable.has(path)
    if (!list && !file && !edit) return blocked
    if (edit && multi && !consulted) {
      // The healer can correct this. The controller still rejects a repair without a diagnosis.
      act = true
      const reason =
        'Not applied. Consult at least one specialist with the subagent tool, wait for the ' +
        'diagnosis, then edit.'
      return { block: true, reason }
    }
    try {
      policy.safePath(process.cwd(), path, list)
    } catch {
      return blocked
    }
  })
  pi.on('session_start', () => {
    const tools = ['read', 'ls', 'grep']
    if (!child) tools.push('edit')
    if (multi) tools.push('subagent')
    pi.setActiveTools(tools)
  })
}
