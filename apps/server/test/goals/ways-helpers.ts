import { GoalViewSchema, type GoalView, type Message } from '@score/contract'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { vi } from 'vitest'
import { FAKE_CLI } from '../runtimes/coding-fixtures.ts'
import { addAgent, newHome, rowsOf, start, type Joined } from '../score/join-helpers.ts'

// A whole server with stand-in programs, and a goal in a room of it with somebody from outside on its card: what the ways into a
// chat do then (decision 257). `[slow]` in the goal's text: its first turn never ends.

export interface Way {
  joined: Joined
  room: string
  prompts(): { cwd: string; prompt: string }[]
}
/** `helper`, one of Score's own agents, leads; `coder` and `mason` are members, `guest` is not. */
export async function wayIn(): Promise<Way> {
  const home = newHome()
  const log = join(home, '..', 'programs.log')
  vi.stubEnv('SCORE_CODING_FAKE_CLI', FAKE_CLI)
  vi.stubEnv('SCORE_CODING_FAKE_LOG', log)
  const joined = await start(home)
  await addAgent(joined)
  for (const id of ['coder', 'mason', 'guest']) {
    const workspace = join(home, '..', id)
    mkdirSync(workspace, { recursive: true })
    await joined.api('POST', '/api/coding-agents', {
      ...{ id, name: id, runtime: 'claude-code', workspace, permission: 'workspace-write' },
      ...{ acknowledgeReads: true, style: { color: '#19C39A', shape: 'hexagon' } },
    })
  }
  const members = ['helper', 'coder', 'mason']
  const made = await joined.api<{ id: string }>('POST', '/api/team-rooms', { name: 'Work', members, leadAgentId: 'helper' }) // prettier-ignore
  const prompts = () =>
    existsSync(log)
      ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { cwd: string; prompt: string }) // prettier-ignore
      : []
  return { joined, room: made.id, prompts }
}
export const write = ({ joined, room }: Way, text: string, more: object = {}) =>
  joined.request('POST', `/api/rooms/${room}/messages`, { text, ...more })
export const view = async ({ joined }: Way, id: string): Promise<GoalView> =>
  GoalViewSchema.parse((await joined.api<{ goal: unknown }>('GET', `/api/goals/${id}`)).goal)

/** A goal with `guest` on its card, at work. */
export async function goalAtWork(
  way: Way,
  text = 'Never ends. [slow]',
  more: object = {},
  orders: object = {},
): Promise<GoalView> {
  // prettier-ignore
  const said = await write(way, `@guest /goal ${text}`, more)
  if (said.statusCode !== 200) throw new Error(said.body)
  const part = said.json<{ message: Message }>().message.parts.find(({ kind }) => kind === 'goal')
  const id = part?.kind === 'goal' ? part.goalId : ''
  const card = await view(way, id)
  await way.joined.api('PUT', `/api/goals/${id}`, { version: card.version, orders: { ...card.orders, ...orders } }) // prettier-ignore
  await way.joined.api('POST', `/api/goals/${id}/start`, { version: card.version + 1 })
  if (text.includes('[slow]')) await soon(() => (way.prompts().length > 0 ? true : null))
  return view(way, id)
}
export async function soon<T>(look: () => T | null | Promise<T | null>): Promise<T> {
  for (let i = 0; i < 400; i += 1) {
    const found = await look()
    if (found !== null) return found
    await wait(50)
  }
  throw new Error('It did not happen in 20 s')
}
export const ended = (way: Way, id: string) =>
  soon(async () => ((await view(way, id)).state === 'ended' ? true : null))

/** What must stay as it is, whatever comes in beside the goal. */
export const stateOf = ({ joined }: Way, goal: GoalView) => ({
  goal: rowsOf(joined, 'SELECT state, round FROM goals WHERE id = ?', goal.id),
  orders: rowsOf(joined, 'SELECT * FROM goal_orders WHERE goal_id = ?', goal.id),
  steps: rowsOf(joined, 'SELECT n, agent_id, turn_id FROM goal_steps WHERE goal_id = ?', goal.id),
  words: rowsOf(joined, 'SELECT text FROM goal_words WHERE goal_id = ?', goal.id),
})
/** Turns of a chat that aren't the goal's. */
export const turnsIn = ({ joined }: Way, jobId: string) =>
  rowsOf(joined, "SELECT agent_id, state, input, run_id, turn_id FROM message_runs WHERE job_id = ? AND parent_message_id NOT LIKE 'goal:%' ORDER BY rowid", jobId) // prettier-ignore
export const quiet = (way: Way, jobId: string) =>
  soon(() => (turnsIn(way, jobId).some(({ state }) => ['pending', 'active'].includes(String(state))) ? null : true)) // prettier-ignore
