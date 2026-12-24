import { randomUUID } from 'node:crypto'
import type { CommandResult, Message } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { attachmentNote } from '../../domain/attachment-input.ts'
import { createBrief } from '../../domain/briefs.ts'
import { assertJobOpen } from '../../domain/exchanges/job-life.ts'
import { freezeRef } from '../../domain/exchanges/sharing.ts'
import { jobEvent, updateJob } from '../../domain/exchanges/store.ts'
import { whoWorks } from '../../domain/exchanges/who-works.ts'
import { defaultJobId } from '../../domain/job-sessions.ts'
import { resolveAlias } from '../../domain/model-aliases.ts'
import { homeChanged, mainAgent } from '../../domain/main-agent/main.ts'
import { noteSent } from '../../domain/main-agent/sent.ts'
import { assertRoomFree } from '../../domain/orchestration/ownership.ts'
import { PLAN_FIRST_ADDENDUM } from '../../domain/plan.ts'
import { assertChatOpen, teamIds } from '../../domain/removed-chats.ts'
import { turnRefusal } from '../../domain/room-agents.ts'
import { messageFromRow, readRoom, roomRow, storeMessage } from '../../domain/rooms.ts'
import { routeMessage, modelCommand } from '../../domain/routing.ts'
import { giveMessage } from '../../domain/turn-messages.ts'
import { editableMessage, markEdited } from '../../domain/versions.ts'
import { HttpError } from '../../errors.ts'
import { resolveAttachments } from '../message-attachments.ts'
import type { RoomRouteDeps } from './context.ts'
import { MessageBodySchema, ParamsSchema } from './route-schemas.ts'

export function registerMessagePostRoutes(app: FastifyInstance, deps: RoomRouteDeps): void {
  const { db, ingest, port, clock, media, workspaces, mutation, routing, agents } = deps
  const { assertNotRewinding } = deps

  app.post('/api/rooms/:roomId/messages', mutation, async (request) => {
    const { roomId } = ParamsSchema.parse(request.params)
    db.read((sqlite) => assertRoomFree(sqlite, roomId, 'message.post'))
    assertNotRewinding(roomId)
    const body = MessageBodySchema.parse(request.body)
    // Edit and resend: checked before any side effect (a /assign task) and again inside the transaction below.
    const original = body.edits
      ? db.read((sqlite) => editableMessage(sqlite, roomId, body.edits!))
      : undefined
    if (body.jobId && original?.jobId && body.jobId !== original.jobId)
      throw new HttpError(
        400,
        'bad_request',
        'An edit stays in the job of the message it corrects.',
      )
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
    const before = original?.parts.find((part) => part.kind === 'code')
    if (body.code && room.kind !== 'direct')
      throw new HttpError(400, 'bad_request', 'A file of Code goes only to one agent’s own chat.')
    if (body.home && room.kind !== 'direct')
      throw new HttpError(400, 'bad_request', 'Home writes only to one agent’s own chat.')
    const workIn = db.read((sqlite) => jobId ?? defaultJobId(sqlite, roomId))
    const atWork = db.read((sqlite) => (workIn ? whoWorks(sqlite, workIn) : null))
    const route = routeMessage(body.text, to, room, known, atWork?.agentId)
    // On Home the person speaks to one agent. A name further on in the sentence is somebody they speak of.
    const main = db.read(mainAgent)
    const own = room.leadAgentId
    if (own && route.routedTo.length && (body.home || (main !== null && main.jobId === workIn)))
      route.routedTo = [own]
    let command: CommandResult | null = modelCommand(route.model)
    // `/model <alias>` names the model the alias stands for on each recipient (aliases belong to a profile).
    const typedModel = route.model ?? body.model
    const modelOf = new Map<string, { model: string; provider?: string }>()
    if (typedModel)
      for (const agentId of route.routedTo) {
        const alias = await resolveAlias(port, agentId, typedModel)
        modelOf.set(
          agentId,
          alias
            ? { model: alias.model, ...(alias.provider ? { provider: alias.provider } : {}) }
            : { model: typedModel },
        )
      }
    // Before anything is done for this message: a folder or a file that isn't the agent's to see ends it here.
    const [asked] = route.routedTo
    const screen = app.code?.screen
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
    const id = randomUUID()
    if (route.parsed.command?.kind === 'assign') {
      const assigned = route.parsed.command
      const task = await port.createTask(
        {
          title: assigned.title,
          assignee: assigned.agentId,
          roomId,
          ...(assigned.body === null ? {} : { body: assigned.body }),
        },
        `assign:${id}`,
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
        const made = await attachmentNote({
          agentId,
          documents: attached.documents,
          references: attached.references,
          day,
          workspace: () => {
            if (!workspaces) throw new Error('workspaces are not available')
            return workspaces.open(agentId, (event) =>
              request.log.info({ agentId, workspace: event }, 'workspace write'),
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
            { kind: 'text', text: body.text },
            ...(seen ? [seen.part] : []),
            ...attached.parts,
            ...(body.refs ?? []).map((ref) => freezeRef(sqlite, ref.jobId, now)),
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
        // In an exchanges room the agent the person addresses has the work (PLAN 11.1b). Without a name whoever has it keeps it.
        if (room.routing === 'exchanges' && message.jobId && holder) {
          const keeps = !route.named && whoWorks(sqlite, message.jobId)
          const change = { ...(keeps ? {} : { holder }), state: 'working' as const }
          drafts.push(...updateJob(sqlite, message.jobId, change, now))
        }
        if (original) drafts.push(...markEdited(sqlite, roomId, original, id, now))
        // Plan first admits only the planner; the others are named in its prompt and start from the plan.
        const team = route.routedTo.filter((agentId) => agentId !== planner)
        const teamNote = team.length
          ? `\n\nThe request was addressed to the team: ${route.routedTo.map((id) => `@${id}`).join(', ')}.`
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
                text: body.text,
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
  })
}
