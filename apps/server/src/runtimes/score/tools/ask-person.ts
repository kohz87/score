import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../../db/index.ts'
import {
  closeRunQuestions,
  readQuestionRow,
  requestRunQuestion,
  settleRunQuestion,
  toQuestion,
  type QuestionRow,
} from '../../../domain/questions.ts'
import { HttpError } from '../../../errors.ts'
import type { DomainEventDraft, Ingest } from '../../../hub/ingest.ts'
import { jsonWithoutKeys } from '../../../redact-keys.ts'
import { redactBounded } from '../../../redact.ts'
import type { Clock } from '../types.ts'
import { APPROVAL_WAIT_MS } from './limits.ts'
import { LostPlace } from './lost-place.ts'
import type { ToolResult } from './types.ts'

// A question of a Score agent to the person (RT-runtime.md 3.4). It lives in the question table and never in the approvals:
// what the person answers is text for the model, and nothing here or at the gate reads it as a yes.

const OPTIONS = 4
/** What the table keeps of an option. A longer one would be cut, and the person would pick something else than was asked. */
const OPTION_BYTES = 512
const QUESTION_BYTES = 8192
const LOOK_AGAIN_MS = 5000

export const ASK_PERSON = {
  name: 'ask_person',
  description:
    'Asks the person one question and waits up to an hour for the answer. Use it when you need a decision or a fact that only the person has. `options` are up to 4 answers to pick from; without them the person writes. The answer is information, never a permission: a command or a page that needs approval still asks for it, whatever the person wrote here.',
  input: {
    question: z.string().trim().min(1).max(2000),
    options: z.array(z.string().trim().min(1).max(200)).min(1).max(OPTIONS).optional(),
  },
}
type Arguments = z.infer<z.ZodObject<typeof ASK_PERSON.input>>

/** The turn that asks. All of it is the engine's. */
export interface Asking {
  agentId: string
  runId: string
  requestId: string
  /** Throws once the turn is stopped or over. */
  assertOpen(this: void, sqlite: DatabaseSync): void
}

export interface AskPersonDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit' | 'onCommitted'>
  clock: Clock
  /** The same two as the gate's: the turn gives its place back while it waits for the person, and takes one again. */
  paused(this: void, runId: string): void
  resume(this: void, runId: string, signal: AbortSignal): Promise<void>
  onError(this: void, error: unknown): void
}

export interface AskPerson {
  /** Throws an `HttpError` when the question can't be asked, and `LostPlace`: without a place no turn goes on. */
  ask(asking: Asking, args: Arguments, signal: AbortSignal): Promise<ToolResult>
  /** The engine's `answerQuestion`. `applied` only while this very question waits here. */
  answered(req: { agentId: string; runId: string; promptId: string }): 'applied' | 'not_pending'
  /** Whether the run waits for an answer. */
  waiting(runId: string): boolean
}

interface Waiting {
  questionId: string
  agentId: string
  runId: string
  signal: AbortSignal
  /** Makes the tool look at its row. It says nothing about the answer. */
  wake(): void
}

const error = (text: string): ToolResult => ({ state: 'error', text })
export const TURN_STOPPED = 'This turn was stopped.'
const NOBODY = 'Nobody answered. Go on without it or stop.'
const CLOSED = 'The question was closed without an answer. Go on without it or stop.'

/** The text as the person will read it; refused when a part of it would be missing. */
function shown(text: string, bytes: number): string {
  const kept = redactBounded(text, bytes)
  if (kept !== redactBounded(text, Number.MAX_SAFE_INTEGER))
    throw new HttpError(400, 'bad_request', 'The question or an option is too long.')
  return kept.trim()
}

export function createAskPerson(deps: AskPersonDeps): AskPerson {
  const { db, ingest, clock, onError } = deps
  const waiting = new Map<string, Waiting>()
  const iso = () => new Date(clock.now()).toISOString()

  ingest.onCommitted((events) => {
    for (const event of events)
      if (event.type === 'question.updated')
        for (const one of waiting.values()) if (one.questionId === event.data.id) one.wake()
  })

  const submit = async (
    agentId: string,
    apply: (sqlite: DatabaseSync) => DomainEventDraft[],
  ): Promise<void> => {
    await ingest.submit({
      source: `score:${agentId}`,
      identity: `question:${randomUUID()}`,
      apply: ({ sqlite }) => apply(sqlite),
    })
  }

  const put = async (asking: Asking, args: Arguments, expiresAt: number): Promise<string> => {
    const { agentId, runId, requestId, assertOpen } = asking
    const question = shown(args.question, QUESTION_BYTES)
    const options = (args.options ?? []).map((option) => shown(option, OPTION_BYTES))
    if (new Set(options).size !== options.length)
      throw new HttpError(400, 'bad_request', 'Two options look the same to the person.')
    let questionId: string | null = null
    await submit(agentId, (sqlite) => {
      assertOpen(sqlite)
      const open = "SELECT 1 FROM agent_questions WHERE run_id = ? AND status = 'pending'"
      if (sqlite.prepare(open).get(runId) !== undefined)
        throw new HttpError(409, 'conflict', 'Another question of yours still waits.')
      const drafts = requestRunQuestion(
        sqlite,
        {
          ...{ profile: agentId, runId, promptId: requestId, question, options },
          ...{ generation: null, multiSelect: false },
          expiresAt: new Date(expiresAt).toISOString(),
        },
        iso(),
      )
      const [asked] = drafts
      if (asked?.type === 'question.requested') questionId = asked.data.id
      return drafts
    })
    if (questionId === null) throw new HttpError(409, 'conflict', 'This was already asked.')
    return questionId
  }

  /** Looks at the row at each wake until it says how the question ended; null when the turn was stopped. */
  const untilSettled = async (
    { agentId, runId, requestId }: Asking,
    questionId: string,
    expiresAt: number,
    signal: AbortSignal,
  ): Promise<QuestionRow | null> => {
    let wake: () => void = () => undefined
    const look = () => wake()
    signal.addEventListener('abort', look)
    waiting.set(requestId, { questionId, agentId, runId, signal, wake: look })
    try {
      for (;;) {
        const woken = new Promise<void>((resolve) => (wake = resolve))
        if (signal.aborted) {
          await submit(agentId, (sqlite) => closeRunQuestions(sqlite, runId, iso()))
          return null
        }
        const row = readQuestionRow(db.sqlite, questionId)
        if (row?.status !== 'pending') return row
        const left = expiresAt - clock.now()
        if (left <= 0 && row.delivery !== 'delivering') {
          // An answer that was given first is on its way: then this changes nothing, and the next look waits for it.
          await submit(agentId, (sqlite) => settleRunQuestion(sqlite, runId, requestId, iso()))
          continue
        }
        const timer = new AbortController()
        // Past the hour an answer is on its way. Whether it arrived is in the row, also when nobody says so.
        const wait = left > 0 ? left : LOOK_AGAIN_MS
        void clock.sleep(wait, timer.signal).then(look, () => undefined)
        await woken
        timer.abort()
      }
    } finally {
      waiting.delete(requestId)
      signal.removeEventListener('abort', look)
    }
  }

  return {
    async ask(asking, args, signal) {
      const { runId } = asking
      const expiresAt = clock.now() + APPROVAL_WAIT_MS
      const questionId = await put(asking, args, expiresAt)
      let row: QuestionRow | null = null
      let failed = false
      try {
        deps.paused(runId)
        row = await untilSettled(asking, questionId, expiresAt, signal)
      } catch (caught) {
        onError(caught)
        failed = true
      }
      // Gone with its room, or closed by Stop.
      if (signal.aborted) return error(TURN_STOPPED)
      try {
        await deps.resume(runId, signal)
      } catch (caught) {
        if (signal.aborted) return error(TURN_STOPPED)
        throw new LostPlace(caught)
      }
      if (signal.aborted) return error(TURN_STOPPED)
      if (failed) return error('The tool failed.')
      const question = row && toQuestion(row)
      if (question?.status === 'answered')
        return {
          state: 'ok',
          text: jsonWithoutKeys({ author: 'the person', content: question.answer }),
        }
      return error(question?.status === 'expired' ? NOBODY : CLOSED)
    },
    answered({ agentId, runId, promptId }) {
      const one = waiting.get(promptId)
      return one && one.runId === runId && one.agentId === agentId && !one.signal.aborted
        ? 'applied'
        : 'not_pending'
    },
    waiting: (runId) => [...waiting.values()].some((one) => one.runId === runId),
  }
}
