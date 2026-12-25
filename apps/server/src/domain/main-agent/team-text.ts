import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { capabilitiesOf } from '../../engines/engine-of.ts'
import { modelName } from '../../runtimes/score/tools/names.ts'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { wasRemoved } from '../score-tasks/ending.ts'
import { workPaused } from '../work/paused.ts'
import { taskOfJob } from './giver.ts'
import { mainAgent } from './main.ts'

// What the main agent is told about itself on Home: whom it can give work to, and how that goes.

export const GIVE = 'tasks.give'
/** For whoever gave work out: the answer to a question of it, and the card of one that waits, once more. */
export const ANSWER = 'tasks.answer'
export const ASK_START = 'tasks.ask_start'

const MOST = 40
const line = (text: string, most: number): string =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, most)
    .replace(/[\uD800-\uDBFF]$/, '')

/** Whether work can be given to the agent at all; its engine may still be off. */
export const takesWork = (sqlite: DatabaseSync, agentId: string): boolean =>
  capabilitiesOf(sqlite, agentId)?.tasks === true && !wasRemoved(sqlite, agentId)

/** Why the agent can't do a task just now, in words for whoever wants to give it one; null: it can. */
export function whyNotNow(sqlite: DatabaseSync, agentId: string): string | null {
  if (wasRemoved(sqlite, agentId)) return 'it was removed.'
  if (capabilitiesOf(sqlite, agentId)?.tasks !== true)
    return 'what runs it isn’t part of this version of Score.'
  const state = lifecycleOf(sqlite, agentId)?.state ?? 'ready'
  if (state === 'needs_attention') return 'it isn’t set up right. A person has to look at its page.'
  if (state !== 'ready') return 'it isn’t ready yet. Try again in a moment.'
  return workPaused(sqlite, agentId) ? 'it is paused. A person can let it go on.' : null
}

const AgentRow = z.object({
  id: z.string(),
  name: z.string().nullable(),
  role: z.string().nullable(),
})
/** The agents that `me` can give work to, a line each. */
export function agentsLine(sqlite: DatabaseSync, me: string): string[] {
  return z
    .array(AgentRow)
    .parse(
      sqlite
        .prepare(
          `SELECT id, json_extract(detail, '$.name') AS name, json_extract(detail, '$.role') AS role FROM agents_proj ORDER BY id`,
        )
        .all(),
    )
    .filter(({ id }) => id !== me && takesWork(sqlite, id))
    .slice(0, MOST)
    .map(({ id, name, role }) => {
      const said = [name !== null && name !== id ? line(name, 80) : '', role ? line(role, 160) : '']
      const not = whyNotNow(sqlite, id)
      return `- ${[id, ...said.filter(Boolean), ...(not ? [`not now: ${not}`] : [])].join(' · ')}`
    })
}

const RoomRow = z.object({
  id: z.string(),
  name: z.string(),
  lead: z.string().nullable(),
  members: z.string().transform((text) => z.array(z.string()).parse(JSON.parse(text))),
})
/** The rooms work can be given to: group chats that are in use, with somebody who leads them. */
export const openRooms = (sqlite: DatabaseSync): z.infer<typeof RoomRow>[] =>
  z
    .array(RoomRow)
    .parse(
      sqlite
        .prepare(
          `SELECT id, name, lead_agent_id AS lead, members FROM rooms WHERE kind = 'room' AND archived = 0 ORDER BY updated_at DESC, id`,
        )
        .all(),
    )

/** Empty in every other chat, and for every other agent. */
export function mainSection(sqlite: DatabaseSync, agentId: string, jobId: string | null): string {
  const main = mainAgent(sqlite)
  if (main?.agentId !== agentId || jobId === null) return ''
  const onTask = taskOfJob(sqlite, jobId)?.open === true
  const { room_id: roomId } =
    sqlite.prepare('SELECT room_id FROM jobs WHERE id = ?').get(jobId) ?? {}
  if (roomId !== main.roomId && !onTask) return ''
  const agents = agentsLine(sqlite, agentId)
  const rooms = openRooms(sqlite)
    .slice(0, MOST)
    .map(({ id, name, lead, members }) => {
      const led = lead === null ? 'nobody leads it' : `led by ${lead}`
      return `- ${id} · ${line(name, 80)} · ${led}, with ${line(members.join(', '), 200)}`
    })
  return [
    onTask
      ? 'You are the person’s main agent, and this is a task of its own. Do yourself what you can do well here.'
      : 'You are the person’s main agent, and this is your ongoing chat with them. Do yourself what you can do well here.',
    ...(agents.length
      ? [
          `Give other work to the agent or room that fits it, with ${modelName(GIVE)}. It runs there by itself, or waits for the person’s Start when the tool says so: then they have its card with the whole text and a Start button, here and in the bell. When they ask you to start it, call ${modelName(ASK_START)}, which shows them that card again. Its result comes back to you in this chat in a later turn. So don’t wait for it, and never make up a result. Say in a sentence whom you gave what.${onTask ? ' Your own task isn’t done before that work has come back.' : ''}`,
          `Agents:\n${agents.join('\n')}`,
          ...(rooms.length ? [`Rooms:\n${rooms.join('\n')}`] : []),
        ]
      : ['There is no other agent to give work to.']),
  ].join('\n\n')
}
