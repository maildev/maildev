import policy from './repair-policy.cjs'

export default function guard(pi) {
  const editable = new Set(JSON.parse(process.env.CI_EDITABLE))
  const limit = Number(process.env.CI_TURNS)
  let calls = 0
  pi.on('turn_start', (_, ctx) => {
    if (++calls > limit) ctx.abort()
  })
  pi.on('tool_call', ({ toolName, input }) => {
    const path = input.path ?? '.'
    const blocked = { block: true, reason: 'Use relative source paths and edit only listed files.' }
    if (typeof path !== 'string') return blocked
    const list = toolName === 'ls'
    if (list) {
      if (!/^packages(?:\/[\w-]+(?:\/src(?:\/[\w-]+)*)?)?$/.test(path)) return blocked
    } else if (
      !policy.eligible(path) ||
      !(toolName === 'read' || (toolName === 'edit' && editable.has(path)))
    )
      return blocked
    try {
      policy.safePath(process.cwd(), path, list)
    } catch {
      return blocked
    }
  })
  pi.on('session_start', () =>
    pi.setActiveTools(limit === 1 ? [] : editable.size ? ['read', 'ls', 'edit'] : ['read', 'ls'])
  )
}
