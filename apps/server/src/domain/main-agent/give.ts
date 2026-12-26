import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { assertStartsUnwatched } from '../../engines/unwatched.ts'
import { HttpError } from '../../errors.ts'
import { checkText } from '../../mcp/handlers/limits.ts'
import {
  START_HELP,
  START_INPUT,
  startsWhen,
  waitOf,
  type StartInput,
} from '../../mcp/handlers/start-input.ts'
import { assertKnows, assertNotTooMany, BODY_BYTES, TITLE_BYTES } from '../../mcp/handlers/tasks.ts'
import type { OwnTool } from '../../mcp/handlers/types.ts'
import { assertAgentAdmits } from '../agent-lifecycle.ts'
import { carryStrangers } from '../connector-sign-in/strangers.ts'
import type { AsksStart } from '../score-tasks/needs.ts'
import { project } from '../score-tasks/rows.ts'
import { createTask } from '../score-tasks/store.ts'
import { homeChanged } from './main.ts'
import { mayStart, nextOf } from './may-start.ts'
import { assertNotFull, homeTurn, notePassed } from './passed.ts'
import { canTake, hasCard, noteRefusal, reasonFor } from './refused-gives.ts'
import { rulesFor } from './rules.ts'
import { GIVE, openRooms } from './team-text.ts'

// `tasks.give`: the main agent passes work on, from its chat with the person or from a task of its own. It makes a task as any
// other; whether it starts by itself says `may-start.ts`, and what waits has a card with its whole text and a Start. The right
// comes with being the main agent, so no switch is needed, and nobody else has the tool, no MCP client either.

const refused = (message: string) => new HttpError(400, 'bad_request', message)

const NEVER =
  'The person’s rule is that you never give work to other agents. Do it yourself, or say what you would have given to whom.'

interface Work extends StartInput {
  title: string
  body?: string | undefined
  agentId?: string | undefined
  roomId?: string | undefined
}

const give: OwnTool<Work> = {
  name: GIVE,
  writes: true,
  description:
    'Give work to another agent, or to a room: to its lead, or to the member you name. The result comes back to you in this chat. It starts by itself, or waits until the person starts it; the answer says which. Put into `body` everything they need to know: they can’t read this chat. ' +
    START_HELP,
  input: {
    title: z.string().trim().min(1).max(TITLE_BYTES),
    body: z.string().max(BODY_BYTES).optional(),
    agentId: z.string().min(1).max(64).optional(),
    roomId: z.string().min(1).max(256).optional(),
    ...START_INPUT,
  },
  async run(caller, { title, body, agentId: named, roomId, ...start }, { ingest }) {
    checkText(title, TITLE_BYTES)
    if (body !== undefined) checkText(body, BODY_BYTES)
    const made: {
      id: string
      key: string
      agentId: string
      roomId: string | null
      asks: AsksStart | undefined
      startsWhen: string | null
    }[] = []
    let refusal: string | undefined
    await ingest.submit({
      source: 'task-actions',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        if (caller.via !== 'engine')
          throw new HttpError(403, 'not_main', 'Only the main agent can give work out.')
        caller.assertOpen(sqlite)
        const giver = homeTurn(sqlite, caller)
        if (!giver)
          throw new HttpError(403, 'not_main', 'Only the main agent can give work out, on Home.')
        // The gate has asked the same; the rule may be another one since.
        const rule = rulesFor(sqlite, caller.agentId)?.give
        if (rule === undefined || rule === 'never') throw new HttpError(403, 'rule_never', NEVER)
        assertAgentAdmits(sqlite, caller.agentId)
        assertNotFull(sqlite, giver.chainId)
        assertNotTooMany(sqlite, caller.agentId, now)
        const room = roomId === undefined ? null : openRooms(sqlite).find(({ id }) => id === roomId)
        if (room === undefined) throw refused('Couldn’t find that room.')
        const agentId = named ?? room?.lead ?? undefined
        if (agentId === undefined)
          throw refused(
            room
              ? 'Nobody leads that room. Name one of its agents.'
              : 'Say which agent or room gets it.',
          )
        if (agentId === caller.agentId)
          throw refused('That is you. Do it yourself, or name another agent.')
        if (!sqlite.prepare('SELECT 1 FROM agents_proj WHERE id = ?').get(agentId))
          throw refused('Couldn’t find that agent.')
        if (room && !room.members.includes(agentId)) throw refused(`${agentId} isn’t in that room.`)
        for (const id of start.dependsOn ?? []) assertKnows(sqlite, caller.agentId, null, id)
        const refusing = { chainId: giver.chainId, giver: caller.agentId, to: agentId, title, body }
        // The person has a card for this very work already and says who does it.
        refusal = hasCard(sqlite, refusing)
        if (refusal !== undefined) return []
        if (!canTake(sqlite, agentId)) {
          const who = { runId: caller.runId }
          const noted = noteRefusal(sqlite, refusing, who, reasonFor(sqlite, agentId), now)
          refusal = noted.text
          return noted.drafts
        }
        const { asksStart: asks, ...chain } = mayStart(sqlite, {
          ...{ from: caller.agentId, to: agentId, turn: giver, leads: false },
          ...{ who: { runId: caller.runId }, after: start.dependsOn },
        })
        const { task, drafts } = createTask(
          sqlite,
          {
            ...{
              title,
              body,
              assignee: agentId,
              createdBy: caller.agentId,
              origin: 'agent',
              wanted: asks === undefined,
              dependsOn: start.dependsOn,
              ...{ asksStart: asks, ...chain },
            },
            ...waitOf(start),
            ...(room ? { roomId: room.id } : {}),
          },
          now,
        )
        assertStartsUnwatched(sqlite, task.id)
        notePassed(sqlite, task.id, giver, asks)
        carryStrangers(sqlite, { runId: caller.runId }, { kind: 'task', id: task.id })
        made.push({
          ...{ id: task.id, key: task.key, agentId, roomId: room?.id ?? null },
          asks,
          startsWhen: startsWhen(task),
        })
        // Once more, now that it is known where it was given: a card that waits stands in that chat too.
        const shown = asks ? [project(sqlite, task.id, now)] : []
        return [...drafts, ...shown, homeChanged(sqlite)]
      },
    })
    if (refusal !== undefined) throw new HttpError(422, 'cannot_take', refusal)
    const { asks, ...task } = made[0]!
    return { ...task, startsByItself: asks === undefined, next: nextOf(asks, task.startsWhen) }
  },
}
export const GIVE_TOOLS: readonly OwnTool[] = [give as OwnTool]
