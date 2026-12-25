import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { assertTakesTasks } from '../../engines/own-work.ts'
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
import { carryStrangers, outsideReached } from '../connector-sign-in/strangers.ts'
import { createTask } from '../score-tasks/store.ts'
import { homeChanged } from './main.ts'
import { homeTurn, notePassed, PASSED_PER_MESSAGE, passedFor, type Held } from './passed.ts'
import { rulesFor } from './rules.ts'
import { GIVE, openRooms } from './team-text.ts'

// `tasks.give`: the main agent passes work on. It makes a task as any other, which starts by itself because the person asked for
// it. Once words of the web or of strangers are in the chat they may be what asks, so it waits for the person, whatever their rule
// for giving work out says; and it waits when that rule is to ask. The right comes with being the main agent, so no switch is needed, and nobody else has the tool, no MCP client either.

const refused = (message: string) => new HttpError(400, 'bad_request', message)

const STARTS = 'It starts by itself. You get the result here in a later turn.'
const WAITS =
  'It has NOT started. It waits for the person, because this chat holds words from the web, mail or other text of strangers. They read it on its card here and press Start. Tell them so in a sentence, and don’t say that it runs. Once they start it you get the result here in a later turn.'

const WAITS_BY_RULE =
  'It has NOT started. The person wants to be asked before you give work out. They read it on its card here and press Start. Tell them so in a sentence, and don’t say that it runs. Once they start it you get the result here in a later turn.'
const NEVER =
  'The person’s rule is that you never give work to other agents. Do it yourself, or say what you would have given to whom.'
const NEXT: Readonly<Record<NonNullable<Held> | 'none', string>> = {
  ...{ none: STARTS, outside: WAITS, rule: WAITS_BY_RULE },
}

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
    'Give work to another agent, or to a room: to its lead, or to the member you name. The result comes back to you in this chat. It starts by itself, but once this chat holds words from the web, mail or other text of strangers it waits until the person starts it, and so it does when they want to be asked; the answer says which. Put into `body` everything they need to know: they can’t read this chat. ' +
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
      held: Held
      startsWhen: string | null
    }[] = []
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
        if (passedFor(sqlite, giver.chainId) >= PASSED_PER_MESSAGE)
          throw new HttpError(
            429,
            'rate_limited',
            `You gave out ${PASSED_PER_MESSAGE} tasks for this message, and that is the limit. Tell the person what is left, and ask whether to go on.`,
          )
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
        assertTakesTasks(sqlite, agentId)
        for (const id of start.dependsOn ?? []) assertKnows(sqlite, caller.agentId, null, id)
        const held = outsideReached(sqlite, giver) ? 'outside' : rule === 'ask' ? 'rule' : null
        const { task, drafts } = createTask(
          sqlite,
          {
            ...{
              title,
              body,
              assignee: agentId,
              createdBy: caller.agentId,
              origin: 'agent',
              wanted: held === null,
              dependsOn: start.dependsOn,
            },
            ...waitOf(start),
            ...(room ? { roomId: room.id } : {}),
          },
          now,
        )
        assertStartsUnwatched(sqlite, task.id)
        notePassed(sqlite, task.id, giver, held)
        carryStrangers(sqlite, { runId: caller.runId }, { kind: 'task', id: task.id })
        made.push({
          ...{ id: task.id, key: task.key, agentId, roomId: room?.id ?? null },
          held,
          startsWhen: startsWhen(task),
        })
        return [...drafts, homeChanged(sqlite)]
      },
    })
    const { held, ...task } = made[0]!
    const next =
      held === null && task.startsWhen !== null
        ? `It starts by itself, ${task.startsWhen}. You get the result here in a later turn.`
        : NEXT[held ?? 'none']
    return { ...task, startsByItself: held === null, next }
  },
}
export const GIVE_TOOLS: readonly OwnTool[] = [give as OwnTool]
