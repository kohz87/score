import { randomUUID } from 'node:crypto'
import { goalCommand, type CommandResult, type Message } from '@score/contract'
import type { FastifyBaseLogger } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { ServerCode } from '../../start-server-code.ts'
import { attachmentNote } from '../../domain/attachment-input.ts'
import { createBrief } from '../../domain/briefs.ts'
import { markStrangers, STRANGERS_SAID } from '../../domain/connector-sign-in/strangers.ts'
import { roomMembers } from '../../domain/exchanges/actions.ts'
import { assertJobOpen } from '../../domain/exchanges/job-life.ts'
import { freezeRef } from '../../domain/exchanges/sharing.ts'
import { jobEvent, updateJob } from '../../domain/exchanges/store.ts'
import { whoWorks } from '../../domain/exchanges/who-works.ts'
import { defaultJobId } from '../../domain/job-sessions.ts'
import { goalAt, keepWords } from '../../domain/goals/work/store.ts'
import { homeChanged, mainAgent } from '../../domain/main-agent/main.ts'
import { noteSent } from '../../domain/main-agent/sent.ts'
import { modelFor } from '../../domain/model-aliases.ts'
import { joinsRooms } from '../../domain/room-agents.ts'
import { outsiderLines } from '../../domain/not-in-room.ts'
import { assertRoomFree } from '../../domain/orchestration/ownership.ts'
import { PLAN_FIRST_ADDENDUM } from '../../domain/plan.ts'
import { assertChatOpen, teamIds } from '../../domain/removed-chats.ts'
import { turnRefusal } from '../../domain/room-agents.ts'
import { messageFromRow, readRoom, roomRow, storeMessage } from '../../domain/rooms.ts'
import { routeMessage, modelCommand } from '../../domain/routing.ts'
import { noteTyped, typedNote, type Typed } from '../../domain/telling/typed.ts'
import { giveMessage } from '../../domain/turn-messages.ts'
import { editableMessage, markEdited } from '../../domain/versions.ts'
import { engineCan } from '../../engines/own-work.ts'
import { HttpError } from '../../errors.ts'
import { resolveAttachments } from '../message-attachments.ts'
import type { RoomRouteDeps } from './context.ts'
import { postGoal } from './post-goal.ts'
import type { MessageBody } from './route-schemas.ts'
import { assertGoalReads, assertNotGoalRoom } from './to-goal.ts'

/** It comes from somewhere else than the box of a chat: a message in Telegram (RT.U5-2), a suggestion on Home (RT.U5-1), a phone. */
export interface WrittenElsewhere {
  /** Whoever sends it can send it again after a lost answer: its message has the same id then (decision 232). */
  id?: string | undefined
  via?: 'telegram' | undefined
  /** Written in the app on a linked phone of the person. */
  phone?: true | undefined
  /** Whether the person typed these words (decision 231). Null: they pressed a button on what an agent wrote. */
  typed: Typed | null
  /** In Telegram it answers a message that Score no longer knows, so it came to the usual chat. */
  lostReply?: boolean | undefined
  /** What others said and the person passed on. It stands under their own words and is never read for names or commands. */
  strangers?: string | undefined
  /** Whether they may still write, for what is done before the message is stored: files go into an agent's folder. */
  still?: ((sqlite: DatabaseSync) => void) | undefined
  /** What has to be stored with the message, or neither is. */
  also: (sqlite: DatabaseSync, message: Message, now: string) => void
}

export type PostMessageDeps = Omit<
  RoomRouteDeps,
  'mutation' | 'validateAgents' | 'refresh' | 'isTeamRoom'
> & {
  screen?: (() => ServerCode['screen'] | undefined) | undefined
  log: Pick<FastifyBaseLogger, 'info'>
}

/** What others said in a message of the person: the server keeps the mark, whatever the page sends back. */
const strangersIn = (message: Message): string | undefined =>
  message.parts
    .flatMap((part) => (part.kind === 'text' && part.strangers ? [part.text] : []))
    .join('\n\n') || undefined
/** A page that was open before it knew the mark sends both back as one text. Changed ones would count as the person's own. */
function ownWords(text: string, others: string | undefined): string {
  if (!others) return text
  const own = text.includes(others) ? text.replace(others, () => '').trim() : text
  if (!own) throw new HttpError(400, 'bad_request', 'Write what should be done with it.')
  // However its spaces and line breaks came back.
  const line = (words: string) => words.replace(/\s+/g, ' ').toLowerCase()
  if (line(own).includes(line(STRANGERS_SAID)))
    throw new HttpError(
      400,
      'bad_request',
      'What you passed on can’t be changed. Reload the page and change only your own words.',
    )
  return own
}

/** Of an edit only what it changes is new; what was the person's own in the message before it still is. */
function typedIn(
  sqlite: DatabaseSync,
  { given = '' }: MessageBody,
  original: Message | undefined,
  from: WrittenElsewhere | undefined,
): Typed | undefined {
  if (from) return from.typed ?? undefined
  if (!original) return { given }
  const before = original.parts.flatMap((part) => (part.kind === 'text' ? [part.text] : []))
  const own = typedNote(sqlite, 'message', original.id)?.text
  return { given: [...before, given].join('\n\n'), own }
}

/** A message of the person: checked, stored, and given to the agents it is for. */
export async function postMessage(
  deps: PostMessageDeps,
  roomId: string,
  body: MessageBody,
  from?: WrittenElsewhere,
) {
  const { db, ingest, port, clock, media, workspaces, routing, agents, log } = deps
  const { assertNotRewinding } = deps
  db.read((sqlite) => assertRoomFree(sqlite, roomId, 'message.post'))
  assertNotRewinding(roomId)
  // Edit and resend: checked before any side effect (a /assign task) and again inside the transaction below.
  const original = body.edits
    ? db.read((sqlite) => editableMessage(sqlite, roomId, body.edits!))
    : undefined
  if (body.jobId && original?.jobId && body.jobId !== original.jobId)
    throw new HttpError(400, 'bad_request', 'An edit stays in the job of the message it corrects.')
  const jobId = body.jobId ?? original?.jobId
  // A closed or deleted job takes no new messages from the person (decision 121): reopen or undo first.
  if (jobId) db.read((sqlite) => assertJobOpen(sqlite, jobId))
  const to = [...new Set(body.to ?? original?.to ?? [])]
  const listed = await agents()
  const known = listed.map((agent) => agent.id)
  db.read((sqlite) => assertChatOpen(sqlite, roomId, teamIds(listed)))
  if (to.some((id) => !known.includes(id)))
    throw new HttpError(400, 'bad_request', 'Couldn’t find that agent.')
  const attached = await resolveAttachments(body.attachments ?? [], media, workspaces, known)
  const mediaIds = attached.mediaIds
  const room = db.read((sqlite) => readRoom(sqlite, roomId, roomRow(sqlite, roomId).updated_at))
  assertNotGoalRoom(db, roomId)
  // Score answers /goal itself (decision 240): it never reaches an agent or its program.
  const words = goalCommand(body.text)
  if (words !== null) return postGoal(deps, { room, body, words }, from)
  if (original?.parts.some((part) => part.kind === 'goal'))
    throw new HttpError(400, 'bad_request', 'A goal is changed on its card.')
  const before = original?.parts.find((part) => part.kind === 'code')
  if (body.code && room.kind !== 'direct')
    throw new HttpError(400, 'bad_request', 'A file of Code goes only to one agent’s own chat.')
  if (body.home && room.kind !== 'direct')
    throw new HttpError(400, 'bad_request', 'Home writes only to one agent’s own chat.')
  const workIn = db.read((sqlite) => jobId ?? defaultJobId(sqlite, roomId))
  const atWork = db.read((sqlite) => (workIn ? whoWorks(sqlite, workIn) : null))
  const goalId = db.read((sqlite) => (workIn ? goalAt(sqlite, workIn) : null))
  if (goalId !== null) assertGoalReads(body, from)
  const others = from?.strangers ?? (original && strangersIn(original))
  const text = original ? ownWords(body.text, others) : body.text
  const typed = db.read((sqlite) => typedIn(sqlite, body, original, from))
  const here = db.read((sqlite) => roomMembers(sqlite, roomId))
  const route = routeMessage(text, to, room, known, atWork?.agentId, here)
  // On Home the person speaks to one agent. A name further on in the sentence is somebody they speak of.
  const main = db.read(mainAgent)
  const own = room.leadAgentId
  if (own && route.routedTo.length && (body.home || (main !== null && main.jobId === workIn)))
    Object.assign(route, { routedTo: [own], outside: [] })
  // What the person writes meanwhile is read when the step that the goal is on ends (decision 241).
  const toGoal = goalId !== null && route.parsed.command === null && !route.model
  if (toGoal) Object.assign(route, { routedTo: [], outside: [] })
  const assign = route.parsed.command?.kind === 'assign' ? route.parsed.command : null
  // A task for somebody who isn't in the room would only wait there for ever. In a one-to-one it is for their own chat.
  const elsewhere = assign !== null && !here.includes(assign.agentId)
  if (
    elsewhere &&
    room.kind !== 'direct' &&
    engineCan(port.engines.engineOf(assign.agentId), 'tasks') &&
    db.read((sqlite) => joinsRooms(sqlite, assign.agentId))
  )
    route.outside = [assign.agentId]
  let command: CommandResult | null = modelCommand(route.model)
  // `/model <alias>` names the model the alias stands for on each recipient (aliases belong to a profile).
  const typedModel = route.model ?? body.model
  const modelOf = new Map<string, { model: string; provider?: string }>()
  if (typedModel)
    for (const agentId of route.routedTo)
      modelOf.set(agentId, await modelFor(port, agentId, typedModel))
  // Before anything is done for this message: a folder or a file that isn't the agent's to see ends it here.
  const [asked] = route.routedTo
  const screen = deps.screen?.()
  if (body.code && (!screen || asked === undefined))
    throw new HttpError(409, 'conflict', 'Code isn’t available here.')
  const seen =
    !screen || asked === undefined
      ? null
      : body.code
        ? await screen.about(asked, body.code)
        : before
          ? await screen.again(asked, before)
          : null
  // A rewind may have started while agents and attachments were being prepared (awaits above): checked again before
  // any external side effect and, below, inside the transaction.
  assertNotRewinding(roomId)
  const id = from?.id ?? randomUUID()
  if (assign && !route.outside.length) {
    const task = await port.createTask(
      {
        ...{ title: assign.title, assignee: assign.agentId },
        ...(elsewhere ? {} : { roomId }),
        ...(assign.body === null ? {} : { body: assign.body }),
      },
      `assign:${id}`,
      typed,
    )
    command = { kind: 'assign', taskId: task.id, taskKey: task.key }
  }
  if (route.parsed.command?.kind === 'routine') {
    const routine = route.parsed.command
    if (!known.includes(routine.agentId))
      throw new HttpError(400, 'bad_request', 'Couldn’t find that agent.')
    const created = await port.createRoutine(
      routine.agentId,
      {
        title: routine.prompt.replace(/\s+/g, ' ').trim().slice(0, 50),
        schedule: routine.schedule,
        prompt: routine.prompt,
      },
      `routine:${id}`,
      typed,
    )
    command = { kind: 'routine', routineId: created.id }
  }
  let message: Message | undefined
  // Plan first goes to the lead when it is among the recipients, otherwise to the first recipient.
  const planner =
    body.planFirst && route.routedTo.length
      ? route.routedTo.includes(room.leadAgentId ?? '')
        ? room.leadAgentId
        : route.routedTo[0]
      : undefined
  // A turn that will be refused never takes the job from whoever has it (they couldn't ask for a review any more).
  const recipients = planner ? [planner] : route.routedTo
  const works = (agentId: string) =>
    port.engines.offReason(agentId) === null &&
    db.read((sqlite) => turnRefusal(sqlite, { agent_id: agentId, room_id: roomId, hop: 0 })) ===
      null
  const holder = recipients.some(works) ? route.routedTo.find(works) : undefined
  // What each addressed agent is told about the attachments (and, for documents, saving them into its workspace).
  const notes = new Map<string, string>()
  const notices: string[] = []
  const day = new Date(clock()).toISOString().slice(0, 10)
  if (attached.documents.length || attached.references.length)
    for (const agentId of recipients) {
      if (from?.still) db.read(from.still)
      const made = await attachmentNote({
        agentId,
        documents: attached.documents,
        references: attached.references,
        day,
        workspace: () => {
          if (!workspaces) throw new Error('workspaces are not available')
          return workspaces.open(agentId, (event) =>
            log.info({ agentId, workspace: event }, 'workspace write'),
          )
        },
      })
      notes.set(agentId, made.note)
      notices.push(...made.notices)
      for (const { mediaId, path } of made.saved) {
        const part = attached.parts.find((p) => p.kind === 'document' && p.mediaId === mediaId)
        if (part?.kind === 'document') part.saved = [...(part.saved ?? []), { agentId, path }]
      }
    }
  // Nobody here can plan it: then the first one outside was asked to.
  const asksToPlan = body.planFirst && (planner ?? route.outside[0])
  const lines = db.read((sqlite) =>
    outsiderLines(sqlite, roomId, route.outside, {
      ...(typedModel ? { model: typedModel } : {}),
      ...(asksToPlan ? { planner: asksToPlan } : {}),
    }),
  )
  // The page draws the lines itself; Telegram has no button for them.
  if (from?.via === 'telegram')
    notices.push(
      ...lines.map(({ text, add }) => (add ? `${text} You can add them in Score.` : text)),
    )
  await ingest.submit({
    source: 'rooms',
    // The message's own: step-ins.ts reads from it when the message came.
    identity: id,
    apply({ sqlite, now }) {
      assertNotRewinding(roomId)
      message = {
        id,
        roomId,
        author: { kind: 'you' },
        to,
        parts: [
          { kind: 'text', text, ...(from?.via ? { via: from.via } : {}), ...(from?.lostReply ? { lostReply: true as const } : {}) }, // prettier-ignore
          ...(others ? [{ kind: 'text' as const, text: others, strangers: true as const }] : []),
          ...(seen ? [seen.part] : []),
          ...attached.parts,
          ...(body.refs ?? []).map((ref) => freezeRef(sqlite, ref.jobId, now)),
          ...lines,
        ],
        createdAt: now,
        streaming: false,
        refs: [],
        ...(original ? { edits: original.id } : {}),
        // An edit stays in the job of the message it corrects.
        ...(jobId ? { jobId } : {}),
      }
      if (original) editableMessage(sqlite, roomId, original.id)
      // Inside the same transaction, so an item deleted since the check above fails the whole message.
      media?.retain(sqlite, mediaIds, now)
      const drafts = storeMessage(sqlite, message, now)
      message = messageFromRow(sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(id))
      from?.also(sqlite, message, now)
      if (toGoal) keepWords(sqlite, { goalId, messageId: id, text })
      if (typed) noteTyped(sqlite, { kind: 'message', id }, text, typed, now)
      if (others && message.jobId) markStrangers(sqlite, { kind: 'job', id: message.jobId })
      // In an exchanges room the agent the person addresses has the work (PLAN 11.1b). Without a name whoever has it keeps it.
      if (room.routing === 'exchanges' && message.jobId && holder) {
        const keeps = !route.named && whoWorks(sqlite, message.jobId)
        const change = { ...(keeps ? {} : { holder }), state: 'working' as const }
        drafts.push(...updateJob(sqlite, message.jobId, change, now))
      }
      if (original) drafts.push(...markEdited(sqlite, roomId, original, id, now))
      // Plan first admits only the planner; the others are named in its prompt and start from the plan.
      const team = [...route.routedTo, ...lines.flatMap(({ add }) => (add ? [add.agentId] : []))]
      const teamNote = team.some((agentId) => agentId !== planner)
        ? `\n\nThe request was addressed to the team: ${team.map((id) => `@${id}`).join(', ')}.`
        : ''
      let starts = false
      for (const agentId of recipients)
        starts =
          giveMessage(
            sqlite,
            {
              parentMessageId: id,
              roomId,
              agentId,
              chainId: id,
              hop: 0,
              input:
                route.input +
                (others ? `\n\n${others}` : '') +
                (seen?.note ?? '') +
                (notes.get(agentId) ?? '') +
                (agentId === planner ? teamNote + PLAN_FIRST_ADDENDUM : ''),
              agents: known,
              ...(agentId === planner ? { planFirst: true } : {}),
              ...(modelOf.has(agentId) ? modelOf.get(agentId) : {}),
            },
            now,
          ) || starts
      // Every human message that starts a turn (or creates a task with /assign) is a brief; one that a waiting turn takes in
      // belongs to that turn's. It is created after the turns are reserved so its first status already counts them.
      if (starts || command?.kind === 'assign')
        drafts.push(
          ...createBrief(
            sqlite,
            {
              id,
              roomId,
              text,
              tasks:
                command?.kind === 'assign' ? [{ taskId: command.taskId, origin: 'assign' }] : [],
            },
            now,
          ),
        )
      if (body.home && own && own !== main?.agentId) {
        noteSent(sqlite, id, own, now)
        drafts.push(homeChanged(sqlite))
      }
      // It may have to wait: who reads it next is told with the job.
      if (atWork && message.jobId) drafts.push(...jobEvent(sqlite, message.jobId))
      return drafts
    },
  })
  routing.kick()
  return { message, routedTo: route.routedTo, command, ...(notices.length ? { notices } : {}) }
}
