import { readdirSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { lookAtApp } from './fake-screen.mjs'

// A turn for a goal (decision 241), made up from what Score asks: whoever starts writes a file each round and lets the next agent on the
// list look at it, who finds it good from the third round on. "[slow]" in the goal: the first turn of a round never ends.

const block = (kind, value) => `\n\n\`\`\`score-${kind}\n${JSON.stringify(value)}\n\`\`\``
const last = (text, pattern) => [...text.matchAll(pattern)].at(-1)?.slice(1).find(Boolean)

export const isGoal = (prompt) => prompt.includes('score-goal') || prompt.includes('{"goal": "…"')

/** The answer, or null: it never comes. */
async function answer(prompt, args) {
  const word = last(prompt, /"word": "(\w+)"|the word “(\w+)”/g)
  const said = (value) => block('goal', { word, ...value })
  if (prompt.includes('{"goal": "…"'))
    return JSON.stringify({ goal: 'A clear goal.', doneWhen: ['It is there.'] })
  if (prompt.includes('Your answer goes back to')) {
    const round = Number(last(prompt, /Look at round (\d+)/g) ?? 0)
    const seen = [...prompt.matchAll(/^- \[([\w-]+)\] /gm)].map(([, line]) => ({
      ...{ line, met: round >= 3, note: round >= 3 ? 'I looked at it' : 'Something is missing' },
    }))
    const saw = await lookAtApp(args, round)
    return `I looked at round ${round}.${saw}${said({ words: 'Looked at it', seen })}`
  }
  const round = last(prompt, /This is round (\d+)/g)
  if (round !== undefined) {
    if (prompt.includes('[slow]')) return null
    writeFileSync(`round-${round}.txt`, `Round ${round}\n`)
    const other = /You may also give parts to [^\n]*?“([\w-]+)”/.exec(prompt)?.[1]
    if (other)
      return `Round ${round} is ready.${block('action', { action: 'ask', to: other, question: `Look at round ${round}, please.` })}`
  }
  const rounds = readdirSync('.').filter((name) => /^round-\d+\.txt$/.test(name)).length
  return `Put together.${said({ nothing_left: rounds >= 3, words: `Wrote file ${rounds}` })}`
}

export async function playGoal(runtime, prompt, args) {
  const text = await answer(prompt, args)
  if (text === null) await new Promise((resolve) => setTimeout(resolve, 600_000))
  const id = randomUUID()
  const usage = { input_tokens: 10, output_tokens: 12 }
  const events =
    runtime === 'codex'
      ? [
          { type: 'thread.started', thread_id: id },
          { type: 'turn.started' },
          { type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text } },
          { type: 'turn.completed', usage },
        ]
      : [
          { type: 'system', subtype: 'init', session_id: id, model: 'claude-sonnet-fixture' },
          {
            type: 'assistant',
            message: { role: 'assistant', content: [{ type: 'text', text }] },
          },
          {
            ...{ type: 'result', subtype: 'success', is_error: false, result: text },
            ...{ session_id: id, total_cost_usd: 0.001, usage },
          },
        ]
  for (const event of events) process.stdout.write(`${JSON.stringify(event)}\n`)
}
