// Sends each planned prompt to the model and stores the proposed test files.
//
//   LLM_API_KEY=... node .github/scripts/test-gen/generate.mjs --plan plan.json
//
// This is the only step that needs the model key. It runs no project code and no
// generated code, and it uses nothing outside the Node standard library.
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const { values: options } = parseArgs({
  options: {
    plan: { type: 'string', default: 'plan.json' },
    out: { type: 'string', default: 'candidates.json' },
  },
})
const agent = (name) => readFileSync(new URL('../../agents/' + name, import.meta.url), 'utf8')
const config = JSON.parse(agent('test-gen.json'))
const { baseUrl, models } = JSON.parse(agent('models.json')).providers[config.provider]
const model = models.find((m) => m.id === config.model)
if (!model) throw Error('Unknown model in models.json')
const key = process.env.LLM_API_KEY
if (!key) throw Error('Missing LLM_API_KEY')
const maxTokens = 8192

async function complete(prompt) {
  const response = await fetch((process.env.LLM_BASE_URL ?? baseUrl) + '/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: model.id,
      max_tokens: maxTokens,
      ...model.samplingParams,
      messages: [
        { role: 'system', content: agent('test-writer.md') },
        { role: 'user', content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(180000),
  })
  // Provider errors can echo the request, so only the status is reported.
  if (!response.ok) throw Error(`Model request failed (HTTP ${response.status})`)
  const { choices, usage } = await response.json()
  // An unusable reply still used tokens, so its usage is kept.
  if (choices[0].finish_reason === 'length') return { error: 'Model output truncated', usage }
  const code = /```(?:typescript|tsx?)\n([\s\S]*?)\n```/.exec(choices[0].message.content)?.[1]
  if (!code) return { error: 'Reply has no TypeScript code block', usage }
  return { content: code + '\n', usage }
}

const { targets } = JSON.parse(readFileSync(options.plan, 'utf8'))
const candidates = []
for (const { testFile, prompt } of targets) {
  const started = performance.now()
  const reply = await complete(prompt).catch((error) => ({ error: error.message }))
  const durationMs = Math.round(performance.now() - started)
  candidates.push({ testFile, model: model.id, ...reply, durationMs })
  console.log(`${testFile}: ${reply.error ?? 'generated'}`)
}
writeFileSync(options.out, JSON.stringify(candidates, null, 2))
