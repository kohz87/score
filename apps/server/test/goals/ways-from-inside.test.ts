import type { Approval, TaskSummary } from '@score/contract'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { insertRow } from '../db-helpers.ts'
import { newChat, rowsOf, say, settled } from '../score/join-helpers.ts'
import {
  ended,
  goalAtWork,
  quiet,
  soon,
  stateOf,
  turnsIn,
  view,
  wayIn,
  write,
  type Way,
} from './ways-helpers.ts'

// Decision 257, by the real ways in from inside of Score: tasks, schedules, agents that hand on, what a chat is told, cards of a
// program and "Let lead decide".

let way: Way
beforeEach(async () => {
  vi.setConfig({ testTimeout: 60_000 })
  way = await wayIn()
})
afterEach(() => void vi.unstubAllEnvs())
const startTask = (id: string, action = 'start') =>
  way.joined.request('POST', `/api/tasks/${id}/actions`, { action })
const taskRow = (id: string) => rowsOf(way.joined, 'SELECT status, job_id, note FROM score_tasks WHERE id = ?', id)[0]! // prettier-ignore
const restsAt = (id: string) =>
  soon(() => (['done', 'blocked'].includes(String(taskRow(id)['status'])) ? taskRow(id) : null))

test('a task works in a chat of its own beside the goal; tried again in a chat with a goal, it waits for it', async () => {
  const { joined, room } = way
  const goal = await goalAtWork(way)
  const before = stateOf(way, goal)
  const make = (assignee: string) =>
    joined.request('POST', '/api/tasks', { title: 'Look', body: '[fixture:task]', assignee, roomId: room }) // prettier-ignore
  const { id } = (await make('mason')).json<TaskSummary>()
  await startTask(id)
  const jobId = String((await restsAt(id))['job_id'])
  expect(jobId).not.toBe(goal.jobId)
  expect([stateOf(way, goal), turnsIn(way, goal.jobId)]).toEqual([before, []])
  // Being on the card makes nobody a member.
  const other = await make('guest')
  if (other.statusCode === 201) {
    await startTask(other.json<TaskSummary>().id)
    expect(await restsAt(other.json<TaskSummary>().id)).toMatchObject({ status: 'blocked' })
  }
  expect(turnsIn(way, goal.jobId)).toEqual([])

  await joined.api('POST', `/api/goals/${goal.id}/end`)
  await joined.api('POST', `/api/jobs/${jobId}/reopen`, {})
  const own = await goalAtWork(way, 'Never ends. [slow]', { jobId })
  const held = stateOf(way, own)
  const turns = turnsIn(way, jobId).length
  expect((await startTask(id, 'unblock')).statusCode).toBeLessThan(300)
  // It waits in “Next up” until the goal has ended.
  await soon(() => rowsOf(joined, 'SELECT 1 FROM room_queue WHERE trigger_id = ?', id)[0] ?? null)
  expect(
    turnsIn(way, jobId)
      .slice(turns)
      .filter(({ run_id }) => run_id !== null),
  ).toEqual([])
  expect(stateOf(way, own)).toEqual(held)
  await joined.api('POST', `/api/goals/${own.id}/end`)
  await soon(() => (turnsIn(way, jobId).length > turns ? true : null))
  await quiet(way, jobId)
  expect(turnsIn(way, jobId).at(-1)).toMatchObject({ agent_id: 'mason', state: 'completed' })
})

test('a repeating job writes into a chat of its own beside the goal', async () => {
  const { joined, room } = way
  const goal = await goalAtWork(way)
  const before = stateOf(way, goal)
  const job = await joined.api<{ id: string }>('POST', '/api/agents/helper/routines', { title: 'Morning', schedule: '0 8 * * *', prompt: '@guest look', timezone: 'UTC', deliverTo: room }) // prettier-ignore
  await joined.api('POST', `/api/routines/${job.id}/run`, {})
  const fire = await soon(() => rowsOf(joined, 'SELECT job_id FROM score_fires WHERE job_id IS NOT NULL')[0] ?? null) // prettier-ignore
  const jobId = String(fire['job_id'])
  expect(jobId).not.toBe(goal.jobId)
  await quiet(way, jobId)
  expect(turnsIn(way, jobId)).toMatchObject([{ agent_id: 'helper', state: 'completed' }])
  expect([stateOf(way, goal), turnsIn(way, goal.jobId)]).toEqual([before, []])
})

test('agents that name others start nobody by it: not in the goal, and in the room not who is only on the card', async () => {
  const { joined, room } = way
  // The made-up program ends with “@reviewer please check the diff.”
  const goal = await goalAtWork(way, 'Build it. [fixture:handoff]', {}, { end: { kind: 'rounds', rounds: 1 } }) // prettier-ignore
  await soon(async () => (['ended', 'paused'].includes((await view(way, goal.id)).state) ? true : null)) // prettier-ignore
  const all = rowsOf(joined, 'SELECT agent_id, parent_message_id AS of FROM message_runs WHERE room_id = ? OR parent_message_id LIKE \'goal:%\'', room) // prettier-ignore
  expect(all.length).toBeGreaterThan(0)
  for (const turn of all) {
    expect(String(turn['of'])).toBe(`goal:${goal.id}`)
    expect(['coder', 'mason', 'guest']).toContain(turn['agent_id'])
  }
  await joined.api('POST', `/api/goals/${goal.id}/end`)
  // The person names the guest in the room: it was there for the goal only.
  await write(way, '@guest look at this')
  await quiet(way, goal.jobId)
  expect(turnsIn(way, goal.jobId).filter(({ agent_id }) => agent_id === 'guest')).toEqual([])
  expect(rowsOf(joined, 'SELECT members FROM rooms WHERE id = ?', room)[0]!['members']).not.toContain('guest') // prettier-ignore
})

test('what the goal came to is told once in its chat, and in no other', async () => {
  const goal = await goalAtWork(way, 'Write the files.', {}, { end: { kind: 'rounds', rounds: 1 } })
  await ended(way, goal.id)
  const OVER = 'A goal of this chat is over'
  const asked = async (text: string) => {
    const { length } = way.prompts()
    expect((await write(way, text)).statusCode).toBe(200)
    await soon(() => (way.prompts().length > length ? true : null))
    await quiet(way, goal.jobId)
    return way.prompts().slice(length).map(({ prompt }) => prompt).join() // prettier-ignore
  }
  const first = await asked('@mason What came out?')
  expect(first.split(OVER)).toHaveLength(2)
  expect(first).toContain('> Write the files.')
  expect(await asked('@mason And now?')).not.toContain(OVER)
  const { joined } = way
  const chat = await newChat(joined, 'guest')
  const { length } = way.prompts()
  await settled(joined, await say(joined, chat, 'What do you know?'))
  expect(way.prompts()[length]!.prompt).not.toMatch(/A goal of this chat|Write the files/)
})

test('a guest’s program asks: the card waits for the person, their yes lets it go on, and the end takes the next one away', async () => {
  const { joined } = way
  const goal = await goalAtWork(way, 'Build it. [fixture:asks]', {}, { starts: 'guest', added: ['coder', 'mason'] }) // prettier-ignore
  const card = () =>
    soon(async () => {
      const { items } = await joined.api<{ items: Approval[] }>('GET', '/api/approvals')
      return items.find((one) => one.agentId === 'guest') ?? null
    })
  const first = await card()
  expect(first).toMatchObject({ actionable: true, command: 'npm run build -- --mode staging' })
  const states = () => rowsOf(joined, "SELECT r.status FROM runs r JOIN message_runs t ON t.run_id = r.id WHERE t.parent_message_id = ? ORDER BY r.rowid", `goal:${goal.id}`).map(({ status }) => status) // prettier-ignore
  expect(states()).toEqual(['waiting_for_approval'])
  // Nothing goes past the card, and what the person writes in the room is no answer to it.
  await write(way, 'yes')
  expect(states()).toEqual(['waiting_for_approval'])
  const { epoch, id } = first as Approval & { epoch?: string }
  const yes = await joined.request('POST', `/api/approvals/${id}/decision`, { choice: 'once', ...(epoch ? { epoch } : {}) }) // prettier-ignore
  expect(yes.statusCode, yes.body).toBeLessThan(300)
  await soon(() => (states()[0] === 'completed' ? true : null))
  await joined.api('POST', `/api/goals/${goal.id}/end`)
  await soon(() => (states().every((state) => state !== 'waiting_for_approval') ? true : null))
  const { items } = await joined.api<{ items: Approval[] }>('GET', '/api/approvals')
  expect(items.filter((one) => one.agentId === 'guest')).toEqual([])
})

test('a member leaves while its program waits for a yes: the card goes, and the goal goes on for its other rounds', async () => {
  const { joined, room } = way
  const goal = await goalAtWork(way, 'Build it. [parts:asks]', {}, { starts: 'coder', added: ['mason'], end: { kind: 'rounds', rounds: 5 } }) // prettier-ignore
  const cards = async () => {
    const { items } = await joined.api<{ items: Approval[] }>('GET', '/api/approvals')
    return items.filter(({ agentId }) => agentId === 'mason')
  }
  await soon(async () => (await cards())[0] ?? null)
  const members = ['helper', 'coder']
  expect((await joined.request('PATCH', `/api/rooms/${room}`, { members })).statusCode).toBe(200)
  await ended(way, goal.id)
  expect(await cards()).toEqual([])
  expect(await view(way, goal.id)).toMatchObject({ round: 3, ended: { outcome: 'met' } })
  const turns = rowsOf(joined, 'SELECT agent_id FROM message_runs WHERE parent_message_id = ? ORDER BY rowid', `goal:${goal.id}`) // prettier-ignore
  expect(turns.map(({ agent_id }) => agent_id).slice(0, 2)).toEqual(['coder', 'mason'])
  expect(new Set(turns.slice(2).map(({ agent_id }) => agent_id))).toEqual(new Set(['coder']))
})

test('“Let lead decide” on an older question of the chat gives the lead no turn beside the goal', async () => {
  const { joined, room } = way
  const paused = (jobId: string) => {
    const now = new Date().toISOString()
    insertRow(joined.server.db.sqlite, 'exchanges', {
      ...{ id: 'old', job_id: jobId, kind: 'review', from_agent_id: 'coder', to_agent_id: 'mason' },
      ...{ state: 'paused_budget', pause_reason: 'exchange_budget', budget: 8, turns_used: 8 },
      ...{ opened_by_turn_id: 'gone', created_at: now, updated_at: now },
    })
  }
  const jobId = String(rowsOf(joined, 'SELECT id FROM jobs WHERE room_id = ? AND is_default = 1', room)[0]!['id']) // prettier-ignore
  paused(jobId)
  // It waits for the person, so a goal doesn't start beside it.
  await expect(goalAtWork(way)).rejects.toThrow('Agents are still at work in this chat')
  joined.server.db.sqlite.prepare("UPDATE exchanges SET state = 'done'").run()
  const id = String(rowsOf(joined, 'SELECT id FROM goals')[0]!['id'])
  await joined.api('POST', `/api/goals/${id}/start`, { version: (await view(way, id)).version })
  await soon(() => (way.prompts().length > 0 ? true : null))
  const goal = await view(way, id)
  const before = stateOf(way, goal)
  joined.server.db.sqlite.prepare("UPDATE exchanges SET state = 'paused_budget'").run()
  await joined.request('POST', '/api/exchanges/old/decision', { option: 'lead_decides' })
  await quiet(way, jobId)
  expect(turnsIn(way, jobId).filter(({ run_id }) => run_id !== null)).toEqual([])
  expect(stateOf(way, goal)).toEqual(before)
})
