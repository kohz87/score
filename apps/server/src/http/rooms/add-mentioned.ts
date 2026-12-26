import { randomUUID } from 'node:crypto'
import { AddMentionedRequestSchema, type Message, type MessagePart } from '@score/contract'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { assertAgentAdmits } from '../../domain/agent-lifecycle.ts'
import { attachmentNote } from '../../domain/attachment-input.ts'
import { createBrief } from '../../domain/brief-links.ts'
import { roomMembers } from '../../domain/exchanges/actions.ts'
import { assertJobOpen } from '../../domain/exchanges/job-life.ts'
import { updateJob } from '../../domain/exchanges/store.ts'
import { whoWorks } from '../../domain/exchanges/who-works.ts'
import { modelFor } from '../../domain/model-aliases.ts'
import { lineIn, nameOf, storeParts, takesMembers } from '../../domain/not-in-room.ts'
import { assertRoomFree } from '../../domain/orchestration/ownership.ts'
import { parseMessage } from '../../domain/parse.ts'
import { PLAN_FIRST_ADDENDUM } from '../../domain/plan.ts'
import { assertChatOpen, teamIds } from '../../domain/removed-chats.ts'
import { messageFromRow, readRoom, roomChanged, roomRow } from '../../domain/rooms.ts'
import { typedNote } from '../../domain/telling/typed.ts'
import { giveMessage } from '../../domain/turn-messages.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { HttpError } from '../../errors.ts'
import { attachedOf } from '../message-attachments.ts'
import type { RoomRouteDeps } from './context.ts'
import { ParamsSchema } from './route-schemas.ts'

const MessageParams = z.object({
  roomId: ParamsSchema.shape.roomId,
  messageId: z.string().min(1).max(200),
})

type AddDeps = Omit<RoomRouteDeps, 'mutation' | 'refresh' | 'isTeamRoom'> & {
  log: Pick<FastifyBaseLogger, 'info'>
}

export function registerAddMentionedRoute(app: FastifyInstance, deps: RoomRouteDeps): void {
  app.post('/api/rooms/:roomId/messages/:messageId/add', deps.mutation, async (request) => {
    const { agentId } = AddMentionedRequestSchema.parse(request.body)
    return addMentioned(
      { ...deps, log: request.log },
      { ...MessageParams.parse(request.params), agentId },
    )
  })
}

/**
 * "Add X" under a message of the person that named somebody who isn't in the room (decision 233): X joins and is given that
 * message, once. The line itself says whether it was done, so a second press, another window or a lost answer changes nothing.
 */
export async function addMentioned(
  deps: AddDeps,
  { roomId, messageId, agentId }: z.infer<typeof MessageParams> & { agentId: string },
  /** Whether they may still do it, asked in each transaction that writes and before files go into the agent's folder. */
  still?: (sqlite: DatabaseSync) => void,
): Promise<Message> {
  const { db, ingest, port, clock, media, workspaces, routing, agents, log } = deps
  const listed = await agents()
  const known = listed.map(({ id }) => id)
  /** Asked again in the write: anything may have changed while the files were put in place. */
  const asked = (sqlite: DatabaseSync) => {
    still?.(sqlite)
    deps.assertNotRewinding(roomId)
    assertRoomFree(sqlite, roomId, 'room.update')
    assertChatOpen(sqlite, roomId, teamIds(listed))
    const row = sqlite
      .prepare(
        "SELECT * FROM messages WHERE id = ? AND room_id = ? AND author_kind = 'you' AND deleted_at IS NULL AND edited_by IS NULL",
      )
      .get(messageId, roomId)
    if (row === undefined) throw new HttpError(404, 'not_found', 'Couldn’t find that message.')
    const message = messageFromRow(row)
    const line = lineIn(message.parts, (part) => part.add?.agentId === agentId)
    if (!line?.add) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    return { message, line: line.add }
  }
  const first = db.read(asked)
  if (first.line.state === 'added') return first.message
  const check = (sqlite: DatabaseSync) => {
    if (!known.includes(agentId)) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    assertAgentAdmits(sqlite, agentId)
    if (!roomMembers(sqlite, roomId).includes(agentId) && !takesMembers(sqlite, roomId))
      throw new HttpError(409, 'conflict', 'Nobody can be added to this chat.')
    if (first.message.jobId) assertJobOpen(sqlite, first.message.jobId)
  }
  db.read(check)
  const { planner } = first.line
  /** Somebody else plans, as when all are in the room: until the plan is started nobody else works on it. */
  const waits = planner !== undefined && planner !== agentId
  // Turned off: it would join and then not answer.
  const off = port.engines.offReason(agentId)
  if (off) throw new HttpError(422, 'unsupported', off)
  await deps.validateAgents([agentId])

  const text = first.message.parts
    .flatMap((part) => (part.kind === 'text' && !part.strangers ? [part.text] : []))
    .join('\n\n')
  const others = first.message.parts
    .flatMap((part) => (part.kind === 'text' && part.strangers ? [part.text] : []))
    .join('\n\n')
  const { command } = parseMessage(text, known)
  const typed = command?.kind === 'model' ? command.model : first.line.model
  const model = typed ? await modelFor(port, agentId, typed) : {}
  let task: { id: string } | undefined
  if (command?.kind === 'assign') {
    // The task may be started at once, so whoever does it is in the room before it is made. Its key is the message's: a
    // press after a crash here finds the same task.
    await ingest.submit({
      ...{ source: 'rooms', identity: randomUUID() },
      apply({ sqlite, now }) {
        if (asked(sqlite).line.state === 'added') return []
        check(sqlite)
        return join(sqlite, roomId, agentId, now)
      },
    })
    const own = db.read((sqlite) => typedNote(sqlite, 'message', messageId)?.text)
    task = await port.createTask(
      {
        ...{ title: command.title, assignee: agentId, roomId },
        ...(command.body === null ? {} : { body: command.body }),
      },
      `assign:${messageId}`,
      { given: text, own },
      still,
    )
  }
  const attached = attachedOf(first.message.parts, media)
  const files = attached.documents.length + attached.references.length > 0
  if (files && still) db.read(still)
  const made =
    command?.kind === 'assign' || waits || !files
      ? null
      : await attachmentNote({
          ...{ agentId, ...attached, day: new Date(clock()).toISOString().slice(0, 10) },
          workspace: () => {
            if (!workspaces) throw new Error('workspaces are not available')
            return workspaces.open(agentId, (event) =>
              log.info({ agentId, workspace: event }, 'workspace write'),
            )
          },
        })
  let answer = first.message
  await ingest.submit({
    ...{ source: 'rooms', identity: randomUUID() },
    apply({ sqlite, now }) {
      const { message, line } = asked(sqlite)
      answer = message
      if (line.state === 'added') return []
      check(sqlite)
      const drafts = join(sqlite, roomId, agentId, now)
      const parts = message.parts.map((part): MessagePart => {
        if (part.kind === 'notice' && part.add?.agentId === agentId)
          return {
            ...part,
            text: waits
              ? `${nameOf(sqlite, agentId)} was added. ${nameOf(sqlite, planner)} was asked to plan first.`
              : `${nameOf(sqlite, agentId)} was added and has this message.`,
            add: { ...part.add, state: 'added' },
          }
        const saved =
          part.kind === 'document' && made?.saved.find((one) => one.mediaId === part.mediaId)
        return saved
          ? { ...part, saved: [...(part.saved ?? []), { agentId, path: saved.path }] }
          : part
      })
      answer = { ...message, parts }
      drafts.push(...storeParts(sqlite, message, parts, now))
      const brief = { id: messageId, roomId, text }
      if (task)
        return [
          ...drafts,
          ...createBrief(sqlite, { ...brief, tasks: [{ taskId: task.id, origin: 'assign' }] }, now),
        ]
      if (waits) return drafts
      drafts.push(...takesWork(sqlite, message, agentId, now))
      // It answered this message once, before it was taken out of the room.
      const again = sqlite
        .prepare(
          'SELECT count(*) AS n FROM message_runs WHERE parent_message_id = ? AND agent_id = ?',
        )
        .get(messageId, agentId) as { n: number }
      const starts = giveMessage(
        sqlite,
        {
          ...{ parentMessageId: messageId, chainId: messageId, roomId, agentId, hop: 0 },
          input:
            (command?.kind === 'model' ? command.message : text) +
            (others ? `\n\n${others}` : '') +
            (made?.note ?? '') +
            // Whoever plans, nobody works before the person started a plan.
            (planner ? PLAN_FIRST_ADDENDUM : ''),
          agents: known,
          ...(planner ? { planFirst: true } : {}),
          ...model,
          ...(again.n > 0 ? { retryNonce: `added:${again.n}` } : {}),
        },
        now,
      )
      if (starts) drafts.push(...createBrief(sqlite, brief, now))
      return drafts
    },
  })
  routing.kick()
  return answer
}

function join(
  sqlite: DatabaseSync,
  roomId: string,
  agentId: string,
  now: string,
): DomainEventDraft[] {
  const row = roomRow(sqlite, roomId)
  const before = readRoom(sqlite, roomId, row.updated_at)
  if (roomMembers(sqlite, roomId).includes(agentId)) return []
  sqlite
    .prepare('UPDATE rooms SET members = ? WHERE id = ?')
    .run(JSON.stringify([...before.members, agentId]), roomId)
  return roomChanged(sqlite, roomId, now, before)
}

/** As for a message that names it from the start, except that whoever works on the job by now keeps it. */
function takesWork(
  sqlite: DatabaseSync,
  { roomId, jobId }: Message,
  agentId: string,
  now: string,
): DomainEventDraft[] {
  if (!jobId || roomRow(sqlite, roomId).routing !== 'exchanges') return []
  const keeps = whoWorks(sqlite, jobId) !== null
  return updateJob(
    sqlite,
    jobId,
    { ...(keeps ? {} : { holder: agentId }), state: 'working' as const },
    now,
  )
}
