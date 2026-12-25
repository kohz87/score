import type { DatabaseSync } from 'node:sqlite'
import type { Message, MessagePart, NotInRoom } from '@score/contract'
import { assertAgentAdmits } from './agent-lifecycle.ts'
import { readAgentNames } from './agents.ts'
import { roomMembers } from './exchanges/actions.ts'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { DIRECT_ONLY, joinsRooms } from './room-agents.ts'
import { messageFromRow } from './rooms-messages.ts'

// Somebody named in a room who isn't in it (decision 233). They get no turn: a line under the message says so. Under the
// person's own message it can offer to add them, and then holds what is needed to pass the message on.

type Notice = Extract<MessagePart, { kind: 'notice' }>
/** What goes with the message when it is passed on, beside its own words. */
export type PassOn = Pick<NotInRoom, 'model' | 'planner'>

export function nameOf(sqlite: DatabaseSync, agentId: string): string {
  return readAgentNames(sqlite).find(({ id }) => id === agentId)?.name ?? agentId
}

/**
 * Whether the person may add an agent here: a one-to-one stays one, and the room of the whole team has everybody by itself.
 */
export function takesMembers(sqlite: DatabaseSync, roomId: string): boolean {
  const row = sqlite.prepare('SELECT kind, team_everyone FROM rooms WHERE id = ?').get(roomId) as
    { kind: string; team_everyone: number } | undefined
  return row !== undefined && row.kind !== 'direct' && row.team_everyone !== 1
}

/** The line under the person's message, one for each agent it named that isn't there. */
export function outsiderLines(
  sqlite: DatabaseSync,
  roomId: string,
  outside: readonly string[],
  passOn: PassOn = {},
): Notice[] {
  const adds = takesMembers(sqlite, roomId)
  const where = adds ? 'room' : 'chat'
  return outside.map((agentId) => {
    const name = nameOf(sqlite, agentId)
    // Its engine may have no rooms, and then it can't be added either: the line says why.
    const joins = joinsRooms(sqlite, agentId)
    return {
      ...{ kind: 'notice', code: 'not_in_room' },
      text: `${name} isn’t in this ${where}.${adds && !joins ? ` ${DIRECT_ONLY([name])}` : ''}`,
      outside: [agentId],
      ...(adds && joins ? { add: { agentId, state: 'open', ...passOn } } : {}),
    }
  })
}

/**
 * The line under an agent's own message. Nobody is started and nobody can be added from here. `jobId`: the work it was written
 * in. Given work runs where its agent is, so whoever gave it out is no outsider there while it runs (decision 230).
 */
export function mentionedOutsiders(
  sqlite: DatabaseSync,
  roomId: string,
  mentions: readonly string[],
  jobId: string | null = null,
): Notice[] {
  const here = [...roomMembers(sqlite, roomId), ...giversOf(sqlite, jobId)]
  const outside = [...new Set(mentions)].filter((id) => !here.includes(id))
  if (!outside.length) return []
  const text = `${notHere(sqlite, outside)}, so the mention reached nobody.`
  return [{ kind: 'notice', code: 'not_in_room', text: text.slice(0, 500), outside }]
}

/** Whom an agent may name in work that Score starts, as in the person's own message: else nobody would be told of an outsider. */
export const namesFor = (sqlite: DatabaseSync, agentId: string): string[] => [
  ...new Set([agentId, ...readAgentNames(sqlite).map(({ id }) => id)]),
]

/** Made by an agent in a room, a task has only its maker; given from a chat or a task, also who hears what came of it. */
const giversOf = (sqlite: DatabaseSync, jobId: string | null): string[] =>
  sqlite
    .prepare(
      `WITH given AS (SELECT t.* FROM score_tasks t JOIN jobs j ON j.id = t.job_id AND j.is_default = 0
         WHERE t.job_id = ? AND t.status = 'running')
       SELECT created_by AS id FROM given WHERE origin = 'agent'
       UNION SELECT p.agent_id FROM given JOIN passed_tasks p ON p.task_id = given.id`,
    )
    .all(jobId)
    .map((row) => String(row['id']))

function notHere(sqlite: DatabaseSync, outside: readonly string[]): string {
  const names = outside.map((id) => nameOf(sqlite, id))
  const who =
    names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return `${who} ${names.length === 1 ? 'isn’t' : 'aren’t'} in this room`
}

/** Said to the agent itself, in its next turn of this work: agents don't see the lines Score writes under a message. */
export function toldOfOutsiders(
  sqlite: DatabaseSync,
  turn: { turn_id: string; room_id: string; agent_id: string; job_id?: string | null | undefined },
): string | null {
  if (!turn.job_id) return null
  const row = sqlite
    .prepare(
      `SELECT m.* FROM message_runs t JOIN messages m ON m.id = t.message_id
       WHERE t.job_id = ? AND t.agent_id = ? AND t.turn_id != ? AND t.state = 'completed' AND t.purpose IS NULL
         AND m.deleted_at IS NULL ORDER BY t.rowid DESC LIMIT 1`,
    )
    .get(turn.job_id, turn.agent_id, turn.turn_id)
  if (row === undefined) return null
  const line = lineIn(messageFromRow(row).parts, (part) => part.add === undefined)
  // Somebody who was added since is here: "isn't in this room" would send the agent the wrong way.
  const here = roomMembers(sqlite, turn.room_id)
  const outside = line?.outside?.filter((id) => !here.includes(id)) ?? []
  return outside.length
    ? `[Score] About your last message: ${notHere(sqlite, outside)}, so your mention reached nobody. Only the person can add an agent to this room; ask them, or somebody who is here.`
    : null
}

export const lineIn = (
  parts: readonly MessagePart[],
  is: (part: Notice) => boolean,
): Notice | undefined =>
  parts.find(
    (part): part is Notice => part.kind === 'notice' && part.code === 'not_in_room' && is(part),
  )

/** The message with its lines as they are now, for whoever has it open too. */
export function storeParts(
  sqlite: DatabaseSync,
  { id, roomId }: Pick<Message, 'id' | 'roomId'>,
  parts: MessagePart[],
  now: string,
): DomainEventDraft[] {
  sqlite
    .prepare('UPDATE messages SET parts = ?, updated_at = ?, version = version + 1 WHERE id = ?')
    .run(JSON.stringify(parts), now, id)
  return [{ type: 'message.updated', data: { roomId, messageId: id, parts } }]
}

/**
 * "Run again" for an agent that was taken out of the room since: no turn, and the line under the message it answered, there
 * already or not, with what the person is told. Null: the agent is in the room, or there is no such reply, and the usual
 * checks decide.
 */
export function lineForRetry(
  sqlite: DatabaseSync,
  roomId: string,
  replyId: string,
  now: string,
): { drafts: DomainEventDraft[]; why: string } | null {
  const turn = sqlite
    .prepare(
      `SELECT t.agent_id, t.model AS turn_model, t.plan_first, p.* FROM message_runs t JOIN messages p ON p.id = t.parent_message_id
       WHERE t.message_id = ? AND t.room_id = ? AND t.hop = 0 AND t.from_agent_id IS NULL AND t.purpose IS NULL
         AND t.orchestration_attempt_id IS NULL AND p.author_kind = 'you' AND p.deleted_at IS NULL`,
    )
    .get(replyId, roomId) as
    { agent_id: string; turn_model: string | null; plan_first: number } | undefined
  if (!turn || roomMembers(sqlite, roomId).includes(turn.agent_id)) return null
  assertAgentAdmits(sqlite, turn.agent_id)
  const message = messageFromRow(turn)
  const before = lineIn(message.parts, (part) => part.outside?.includes(turn.agent_id) === true)
  const [line] = outsiderLines(sqlite, roomId, [turn.agent_id], {
    ...(turn.turn_model ? { model: turn.turn_model } : {}),
    ...(turn.plan_first ? { planner: turn.agent_id } : {}),
  })
  const others = message.parts.filter((part) => part !== before)
  return {
    drafts: storeParts(sqlite, message, [...others, line!], now),
    // Only what works from here: nobody is added to a one-to-one, or where the agent's engine has no rooms.
    why: line!.add
      ? 'This agent isn’t in this room any more. You can add it under your message.'
      : `${line!.text} Write to it in its own chat instead.`,
  }
}
