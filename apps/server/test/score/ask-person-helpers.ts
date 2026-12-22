import type { AgentQuestionAnswer } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { ScoreDb } from '../../src/db/index.ts'
import {
  beginAnswer,
  closeRunQuestions,
  finishAnswer,
  listQuestions,
} from '../../src/domain/questions.ts'
import type { DomainEventDraft, Ingest } from '../../src/hub/ingest.ts'
import {
  createAskPerson,
  type AskPerson,
  type AskPersonDeps,
} from '../../src/runtimes/score/tools/ask-person.ts'
import type { AskedCall } from '../../src/runtimes/score/tools/types.ts'
import { AT, copyOf } from './engine-helpers.ts'
import { FakeClock } from './loop-helpers.ts'
import { openTurn, RUN } from './own-tools-helpers.ts'

export const settled = async () => {
  for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

/** As `POST /api/questions/:id/answer`, for the newest question; `between` runs while the answer is on its way. */
export async function answerQuestionAs(
  { db, ingest, clock }: { db: ScoreDb; ingest: Ingest; clock: FakeClock },
  tool: Pick<AskPerson, 'answered'>,
  value: AgentQuestionAnswer,
  between = () => Promise.resolve(),
) {
  const { id } = listQuestions(db.sqlite, { status: 'all' })[0]!
  const now = () => new Date(clock.now()).toISOString()
  let target = { agentId: '', runId: '', promptId: '' }
  const write = (apply: (sqlite: ScoreDb['sqlite']) => DomainEventDraft[]) =>
    ingest.submit({
      source: 'test',
      identity: randomUUID(),
      apply: ({ sqlite }) => apply(sqlite),
    })
  await write((sqlite) => {
    const { row, drafts } = beginAnswer(sqlite, id, value, now())
    target = { agentId: row.profile, runId: row.run_id, promptId: row.prompt_id }
    return drafts
  })
  await settled()
  await between()
  const got = tool.answered(target)
  await write((sqlite) => finishAnswer(sqlite, id, got === 'applied' ? 'resolved' : 'gone', now()))
  await settled()
  return got
}

/** The question tool on one database. */
export function questionWorld(
  over: Partial<AskPersonDeps> = {},
  made: { db: ScoreDb; ingest: Ingest } = copyOf(),
) {
  const { db, ingest } = made
  const clock = new FakeClock()
  clock.time = Date.parse(AT)
  const log: string[] = []
  const errors: unknown[] = []
  const tool = createAskPerson({
    db,
    ingest,
    clock,
    paused: () => log.push('paused'),
    resume: () => {
      log.push('resumed')
      return Promise.resolve()
    },
    onError: (error) => errors.push(error),
    ...over,
  })
  openTurn(db)
  const write = (apply: (sqlite: ScoreDb['sqlite'], now: string) => DomainEventDraft[]) =>
    ingest.submit({
      source: 'test',
      identity: randomUUID(),
      apply: ({ sqlite }) => apply(sqlite, new Date(clock.now()).toISOString()),
    })
  let call = 0
  const ask = (
    args: { question: string; options?: string[] } = { question: 'Which one?' },
    signal = new AbortController().signal,
    requestId: AskedCall['requestId'] = `${RUN}:1:${++call}`,
  ) => {
    const asking = { agentId: 'builder', runId: RUN, requestId, assertOpen: () => undefined }
    return tool.ask(asking, args, signal)
  }
  const list = () => listQuestions(db.sqlite, { status: 'all' })
  const answer = (value: AgentQuestionAnswer, between?: () => Promise<void>) =>
    answerQuestionAs({ db, ingest, clock }, tool, value, between)
  return {
    ...{ db, ingest, clock, log, errors, tool, write, ask, list, answer },
    /** What Stop does to the database. */
    close: () => write((sqlite, now) => closeRunQuestions(sqlite, RUN, now)),
  }
}
