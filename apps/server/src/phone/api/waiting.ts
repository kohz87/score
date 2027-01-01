import {
  AppAnswerRequestSchema,
  AppDecidedSchema,
  AppDecideRequestSchema,
  AppWaitingSchema,
  oneTimeYes,
  type AppWaiting,
  type Approval,
  type ListAnswer,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { ApprovalRowSchema, approvalView, readApprovalRow } from '../../domain/approval-store.ts'
import { listQuestions } from '../../domain/questions.ts'
import { needsElsewhere } from '../../domain/needs-elsewhere.ts'
import { lineOf } from '../../domain/what-waits.ts'
import { HttpError } from '../../errors.ts'
import { snapshot } from '../../hub/snapshot.ts'
import { approvalSigned } from '../proofs.ts'
import type { Phone } from '../store.ts'
import { approvalCard } from './card.ts'
import { asked, phoneIn, stillAllowed, type AppApiDeps, type Part } from './context.ts'
import { shownChat } from './shown-chats.ts'
import { needIdOf, tasksThatWait, taskView, whatOf } from './task-view.ts'

// What waits for the person, and their answers (decision 232). An approval counts only with a signature of the phone's second key over
// the card as it is at that moment, and of a list also over what is ticked (decision 228). The yes for the rest of the job is signed
// over what it covers too (decision 281).

/** In all, for the app takes no more. What is answered on the phone comes first; tasks would fall out before anything else. */
const MOST = 1_000
const CHOICES = { approve: 'once', approve_job: 'session', refuse: 'deny' } as const
const CHANGED = 'This changed since you read it. Look at it again.'
const NOT_TICKED = 'Tick what may be done, or refuse the whole list.'
export type WaitingDeps = Pick<
  AppApiDeps,
  'clock' | 'disabled' | 'commandOnPhone' | 'callsOnPhone' | 'showsAll' | 'programOf'
>

const approvalsOf = (sqlite: DatabaseSync, deps: WaitingDeps) =>
  z
    .array(ApprovalRowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT * FROM approvals WHERE visible = 1 AND phase = 'human_pending' AND status = 'pending'
           ORDER BY created_at DESC, id DESC LIMIT ${MOST}`,
        )
        .all(),
    )
    .map((row) => approvalView(sqlite, row, { now: deps.clock(), disabled: deps.disabled() }))
    // One that was answered is on its way.
    .filter(({ delivery, actionable }) => actionable || delivery === 'none')

/** All that the bell of Score's pages counts, newest first of each kind. The kinds that this app can't answer are lines. */
export function waitingOf(
  sqlite: DatabaseSync,
  deps: WaitingDeps,
  phone: Phone | null,
): AppWaiting['items'] {
  return [
    ...approvalsOf(sqlite, deps).map((one) => approvalCard(sqlite, one, phone?.approvalKey != null, deps)), // prettier-ignore
    ...listQuestions(sqlite, { status: 'pending' })
      .filter(({ delivery }) => delivery !== 'delivering')
      .map((question) => ({
        ...{ kind: 'question' as const, id: question.id, at: question.createdAt },
        ...{
          until: question.expiresAt,
          chatId: shownChat(sqlite, question.roomId),
          agentId: question.agentId,
        },
        ...{ question: question.question, options: question.options },
        many: question.multiSelect,
      })),
    ...needsElsewhere(sqlite, deps.programOf).map(({ id, roomId, text, where }) => ({
      ...{ kind: 'other' as const, id, chatId: shownChat(sqlite, roomId) },
      ...{ taskId: null, text, ...(where ? { where } : {}) },
    })),
    // By the rule of the board and the bell: an old one of Hermes' waits too.
    ...tasksThatWait(sqlite, deps.clock()).map((task) => {
      const [what, chat] = [whatOf(task), task.askedIn ?? task.roomId]
      const { title, said = null, need = null } = taskView(sqlite, task)
      const row = { what, agent_id: task.assignee, room_id: chat, title: null }
      return {
        ...{
          kind: 'other' as const,
          id: needIdOf(sqlite, task),
          chatId: shownChat(sqlite, chat),
        },
        ...{ taskId: task.id, text: lineOf(sqlite, row) },
        task: { title, said, need },
      }
    }),
  ].slice(0, MOST)
}

/**
 * What the yes of a phone holds for a card with a list: the ticks, and to a server's question its yes for this once. What a list asks
 * never changes, and the digest covers it: read here, before the write, it is the same there.
 */
function listAnswer(sqlite: DatabaseSync, id: string, ticked: number[] | undefined): ListAnswer {
  const row = readApprovalRow(sqlite, id)
  const list = row && approvalView(sqlite, row).list
  const answer = list?.asks === 'server' ? oneTimeYes(list.fields) : null
  return { ...(ticked ? { ticked } : {}), ...(answer ? { answer } : {}) }
}

const stateOf = ({ status }: Approval) =>
  status === 'approved' ? 'approved' : status === 'denied' ? 'refused' : 'sent'

const ApprovalParams = z.object({ approvalId: z.string().min(1).max(256) })
const QuestionParams = z.object({ questionId: z.string().min(1).max(200) })

export const waitingRoutes: Part = (app, deps) => {
  const { db } = deps
  app.get('/waiting', (request) => {
    const phone = phoneIn(request)
    const { asOfSeq, data } = snapshot(db, (sqlite) => waitingOf(sqlite, deps, phone))
    return AppWaitingSchema.parse({ asOfSeq, items: data })
  })

  app.post('/waiting/approvals/:approvalId', async (request, reply) => {
    const { approvalId } = asked(ApprovalParams, request.params)
    const answer = asked(AppDecideRequestSchema, request.body)
    const phoneId = phoneIn(request).id
    const still = stillAllowed(request)
    const choice = CHOICES[answer.choice]
    const ticked = answer.choice === 'approve' ? answer.ticked : undefined
    const list =
      choice === 'once' ? db.read((sqlite) => listAnswer(sqlite, approvalId, ticked)) : {}
    const approval = await deps.decide({ approvalId, choice, list }, (sqlite, current) => {
      const phone = still(sqlite)
      // A refusal lets nothing happen, so it needs no finger.
      if (answer.choice === 'refuse') return
      if (current.status !== 'pending' || current.delivery !== 'none')
        throw new HttpError(409, 'conflict', 'This was answered already.')
      if ((current.list !== undefined) !== (ticked !== undefined)) throw new HttpError(400, 'bad_request', NOT_TICKED) // prettier-ignore
      const card = approvalCard(sqlite, current, phone.approvalKey !== null, deps)
      if (card.onlyInScore !== null) throw new HttpError(403, 'only_in_score', card.onlyInScore)
      const covers = answer.choice === 'approve_job' ? answer.covers : undefined
      if (card.digest !== answer.digest || (covers !== undefined && covers !== card.forJob))
        throw new HttpError(409, 'changed', CHANGED)
      const said = { phoneId, approvalId, digest: card.digest, ticked, covers }
      if (!approvalSigned(phone.approvalKey!, said, answer.signature))
        throw new HttpError(403, 'not_signed', 'Score couldn’t check your fingerprint, so nothing was approved.') // prettier-ignore
    })
    return reply.code(202).send(AppDecidedSchema.parse({ state: stateOf(approval) }))
  })
  app.post('/waiting/questions/:questionId', async (request, reply) => {
    const { questionId } = asked(QuestionParams, request.params)
    const { answer } = asked(AppAnswerRequestSchema, request.body)
    await deps.answer(questionId, answer, stillAllowed(request))
    return reply.code(202).send(AppDecidedSchema.parse({ state: 'sent' }))
  })
}
