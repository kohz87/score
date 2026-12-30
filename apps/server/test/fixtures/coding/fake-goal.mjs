import { readdirSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { lookAtApp } from './fake-screen.mjs'

// A turn for a goal (decision 241), made up from what Score asks: whoever starts writes a file each round and lets the next agent on the
// list look at it, who finds it good from the third round on. "[slow]" in the goal: the first turn of a round never ends. "[watch]": who looks
// at the app in the first round keeps its screen on for a while, for a person to watch.

const block = (kind, value) => `\n\n\`\`\`score-${kind}\n${JSON.stringify(value)}\n\`\`\``
const last = (text, pattern) => [...text.matchAll(pattern)].at(-1)?.slice(1).find(Boolean)

/** The list of who is watched, as Codex writes it (decision 260): it counts once the work goes on after it. */
const command = { id: 'list_1', type: 'command_execution', command: 'true', aggregated_output: '' }
const LIST = [
  { type: 'thread.started', thread_id: randomUUID() },
  { type: 'turn.started' },
  {
    type: 'item.completed',
    item: {
      ...{ id: 'list_0', type: 'agent_message' },
      text: 'My steps:\n- [x] Read what changed\n- [ ] Look at the app\n- [ ] Say what is wrong',
    },
  },
  { type: 'item.started', item: { ...command, exit_code: null, status: 'in_progress' } },
  { type: 'item.completed', item: { ...command, exit_code: 0, status: 'completed' } },
]

const HAIKU = 'Agents hum at night  \none hand drew the staff they share  \nmorning reads the score'

export const isGoal = (prompt) => prompt.includes('score-goal') || prompt.includes('{"goal": "…"')

/** The answer, or null: it never comes. */
async function answer(prompt, args) {
  const word = last(prompt, /"word": "(\w+)"|the word “(\w+)”/g)
  const said = (value) => block('goal', { word, ...value })
  if (prompt.includes('{"goal": "…"'))
    return JSON.stringify({ goal: 'A clear goal.', doneWhen: ['It is there.'] })
  if (prompt.includes('Your answer goes back to')) {
    if (prompt.includes('Is this haiku good?'))
      return `Is this haiku good? Yes. Approved.${said({ words: 'Approved it' })}`
    const round = Number(last(prompt, /Look at round (\d+)/g) ?? 0)
    const seen = [...prompt.matchAll(/^- \[([\w-]+)\] /gm)].map(([, line]) => ({
      ...{ line, met: round >= 3, note: round >= 3 ? 'I looked at it' : 'Something is missing' },
    }))
    const saw = await lookAtApp(args, round, prompt.includes('[watch]'))
    return `I looked at round ${round}.${saw}${said({ words: 'Looked at it', seen })}`
  }
  // Decision 256: written first, looked at by another one, and only then the last answer, which has what the prompt asks for.
  if (last(prompt, /(write a haiku)/g))
    return `Here is the haiku:\n\n${HAIKU}${block('action', { action: 'ask', to: 'birch', question: 'Is this haiku good?' })}`
  if (prompt.includes('Is this haiku good? Yes.')) {
    const itself = prompt.includes('what was asked for itself, whole')
    const text = itself
      ? `${HAIKU}\n\n**Verdict of birch:** approved, no changes.`
      : 'It is written and approved.'
    return `${text}${said({ nothing_left: true, words: 'Wrote the haiku, had birch review it, and passed on the verdict.' })}`
  }
  const round = last(prompt, /This is round (\d+)/g)
  if (round !== undefined) {
    if (prompt.includes('[slow]')) return null
    writeFileSync(`round-${round}.txt`, `Round ${round}\n`)
    const other = /You may also give parts to [^\n]*?“([\w-]+)”/.exec(prompt)?.[1]
    if (other)
      return `Round ${round} is ready.${block('action', { action: 'ask', to: other, question: `Look at round ${round}, please.${prompt.includes('[watch]') ? ' [watch]' : ''}` })}`
  }
  const rounds = readdirSync('.').filter((name) => /^round-\d+\.txt$/.test(name)).length
  return `Put together.${said({ nothing_left: rounds >= 3, words: `Wrote file ${rounds}` })}`
}

export async function playGoal(runtime, prompt, args) {
  const watched = runtime === 'codex' && prompt.includes('[watch]')
  if (watched) for (const event of LIST) process.stdout.write(`${JSON.stringify(event)}\n`)
  const text = await answer(prompt, args)
  if (text === null) await new Promise((resolve) => setTimeout(resolve, 600_000))
  const id = randomUUID()
  const usage = { input_tokens: 10, output_tokens: 12 }
  const events =
    runtime === 'codex'
      ? [
          ...(watched ? [] : [{ type: 'thread.started', thread_id: id }, { type: 'turn.started' }]),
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
