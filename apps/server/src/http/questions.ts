import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  AnswerQuestionRequestSchema,
  type AgentQuestion,
  type AgentQuestionAnswer,
} from '@score/contract'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import type { Ingest } from '../hub/ingest.ts'
import { snapshot } from '../hub/snapshot.ts'
import { requestIdempotency } from './idempotency.ts'
import {
  beginAnswer,
  finishAnswer,
  listQuestions,
  readQuestion,
  resetInterruptedAnswers,
  toQuestion,
} from '../domain/questions.ts'

// 2.3.0 (decision 128, contract §6a): an agent's clarify question and the person's answer.
const QuerySchema = z.object({
  status: z.enum(['pending', 'all']).default('pending'),
  room: z.string().min(1).max(200).optional(),
})
const RETRY_MS = [100, 1000, 5000, 60_000]
const ParamsSchema = z.object({ questionId: z.string().min(1).max(200) })

/** The person's answer, from wherever they gave it. When `also` throws, it wasn't given. */
export type AnswerQuestion = (
  questionId: string,
  answer: AgentQuestionAnswer,
  also?: (sqlite: DatabaseSync) => void,
) => Promise<AgentQuestion>

export function registerQuestionRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    ingest: Ingest
    port: EnginePort
    onError: (error: unknown) => void
    clock?: () => number
  },
): AnswerQuestion {
  const { db, ingest, port, onError, clock = Date.now } = deps
  // An answer Score was delivering when it stopped is unknown: the person may answer again (Hermes says if it got it).
  app.addHook('onReady', async () => {
    db.tx((sqlite) => resetInterruptedAnswers(sqlite, new Date(clock()).toISOString()))
  })
  app.get('/api/questions', async (request) => {
    const query = QuerySchema.parse(request.query)
    const result = snapshot(db, (sqlite) => ({
      items: listQuestions(sqlite, {
        status: query.status,
        ...(query.room ? { roomId: query.room } : {}),
      }),
    }))
    return { asOfSeq: result.asOfSeq, ...result.data }
  })
  app.get('/api/questions/:questionId', async (request) => {
    const { questionId } = ParamsSchema.parse(request.params)
    return db.read((sqlite) => readQuestion(sqlite, questionId))
  })

  const closing = new AbortController()
  app.addHook('onClose', async () => closing.abort())
  /** Until it is written: the agent waits for this row, and the person can't answer again while it says "delivering". */
  const finish = async (questionId: string, outcome: Parameters<typeof finishAnswer>[2]) => {
    // One identity: a write that went through but reported an error isn't done twice.
    const identity = randomUUID()
    for (let attempt = 0; !closing.signal.aborted; attempt++)
      try {
        await ingest.submit({
          source: 'questions',
          identity,
          apply: ({ sqlite, now }) => finishAnswer(sqlite, questionId, outcome, now),
        })
        return
      } catch (error) {
        onError(error)
        // The question is gone, with its room.
        if (error instanceof HttpError) return
        const wait = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]
        await sleep(wait, undefined, { signal: closing.signal, ref: false }).catch(() => undefined)
      }
  }

  const answerQuestion: AnswerQuestion = async (questionId, answer, also) => {
    let started:
      { result: AgentQuestion; target: Parameters<EnginePort['answerQuestion']>[0] } | undefined
    await ingest.submit({
      source: 'questions',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        also?.(sqlite)
        const { row, text, drafts } = beginAnswer(sqlite, questionId, answer, now)
        started = {
          result: toQuestion(row),
          target: {
            agentId: row.profile,
            runId: row.run_id,
            promptId: row.prompt_id,
            generation: row.generation,
            answer: text,
          },
        }
        return drafts
      },
    })
    const { result, target } = started!
    // Delivered after the reply: the outcome arrives as `question.updated`.
    void Promise.resolve()
      .then(() => port.engines.engineOfRun(target.runId, target.agentId).answerQuestion(target))
      .then(
        (outcome) => (outcome === 'applied' ? ('resolved' as const) : ('gone' as const)),
        (error: unknown) => {
          onError(error)
          return 'failed' as const
        },
      )
      .then((outcome) => finish(questionId, outcome))
      .catch(onError)
    return result
  }
  const receipts = requestIdempotency(db, clock)
  app.post(
    '/api/questions/:questionId/answer',
    { preHandler: [humanGuard(app.pairing), receipts.preHandler], onSend: receipts.onSend },
    async (request, reply) => {
      const { questionId } = ParamsSchema.parse(request.params)
      const body = AnswerQuestionRequestSchema.safeParse(request.body)
      if (!body.success) throw new HttpError(400, 'bad_request', 'That isn’t a valid answer.')
      return reply.code(202).send(await answerQuestion(questionId, body.data.answer))
    },
  )
  return answerQuestion
}
