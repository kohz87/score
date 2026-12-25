import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { capabilitiesOf } from '../../engines/engine-of.ts'
import { modelName } from '../../runtimes/score/tools/names.ts'
import { wasRemoved } from '../score-tasks/ending.ts'
import { mainAgent } from './main.ts'

// What the main agent is told about itself on Home: whom it can give work to, and how that goes.

export const GIVE = 'tasks.give'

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
      return `- ${[id, ...said.filter(Boolean)].join(' · ')}`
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
  if (main?.agentId !== agentId || main.jobId !== jobId) return ''
  const agents = agentsLine(sqlite, agentId)
  const rooms = openRooms(sqlite)
    .slice(0, MOST)
    .map(({ id, name, lead, members }) => {
      const led = lead === null ? 'nobody leads it' : `led by ${lead}`
      return `- ${id} · ${line(name, 80)} · ${led}, with ${line(members.join(', '), 200)}`
    })
  return [
    'You are the person’s main agent, and this is your ongoing chat with them. Do yourself what you can do well here.',
    ...(agents.length
      ? [
          `Give other work to the agent or room that fits it, with ${modelName(GIVE)}. It runs there by itself, or waits for the person’s Start when the tool says so, and its result comes back to you in this chat in a later turn. So don’t wait for it, and never make up a result. Say in a sentence whom you gave what.`,
          `Agents:\n${agents.join('\n')}`,
          ...(rooms.length ? [`Rooms:\n${rooms.join('\n')}`] : []),
        ]
      : ['There is no other agent to give work to.']),
  ].join('\n\n')
}
