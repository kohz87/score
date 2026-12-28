import { randomUUID } from 'node:crypto'
import type { ScoreDb } from '../../../db/index.ts'
import { HttpError } from '../../../errors.ts'
import type { Ingest } from '../../../hub/ingest.ts'
import { storeMessage } from '../../rooms.ts'
import type { GoalDrafter } from '../seam.ts'
import { goalRow } from '../store.ts'
import { roomForGoal } from './room.ts'
import { addStep, openStep, runOfStep, stepRead } from './store.ts'
import { giveDraftTurn, haltStep } from './turns.ts'
import { short } from './words.ts'

// "Draft it for me" (decision 241): one short turn of the agent who starts, in the goal's room. It may only read, whatever the agent
// may do elsewhere (`onlyLooks`), and what it answers is read by `draft.ts` alone.

const DRAFT_MS = 3 * 60_000

const draftInput = (text: string) =>
  [
    'A person wants to give you a goal to work on for a long time. Make their few words into a clear one. Look into the project only as far as you need for that. Change nothing, and don’t begin with the work.',
    '',
    'Their words:',
    `> ${text.trim().replaceAll('\n', '\n> ')}`,
    '',
    'Write as they would write to a colleague, in their language, in short plain sentences: what should be there at the end, and what has to stay as it is. Name no other agents than they do.',
    'Then add up to eight lines that have to be true at the end, each one that somebody can check by looking.',
    '',
    'Answer with this JSON and nothing else:',
    '{"goal": "…", "doneWhen": ["…", "…"]}',
  ].join('\n')

export function createGoalDrafter(deps: {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit' | 'onCommitted'>
  stop(run: { agentId: string; runId: string }): Promise<unknown>
  kick(this: void): void
  onError(this: void, error: unknown): void
  waitMs?: number
}): GoalDrafter {
  const { db, ingest, kick, stop, onError, waitMs = DRAFT_MS } = deps
  const begin = (goalId: string, agentId: string, text: string) =>
    ingest.submit({
      source: 'goals',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        if (openStep(sqlite, goalId))
          throw new HttpError(409, 'conflict', 'A draft is being written already.')
        const { room, events } = roomForGoal(sqlite, goalRow(sqlite, goalId), now)
        const messageId = `goal-draft:${randomUUID()}`
        const said = storeMessage(
          sqlite,
          {
            ...{ id: messageId, roomId: room.room_id, jobId: room.job_id },
            ...{ author: { kind: 'you' }, to: [], refs: [], streaming: false, createdAt: now },
            parts: [{ kind: 'text', text: 'Draft it for me' }],
          },
          now,
        )
        addStep(sqlite, { goalId, partId: null, agentId, input: draftInput(text) }, now)
        giveDraftTurn(sqlite, goalId, { roomId: room.room_id, messageId }, now)
        return [...events, ...said]
      },
    })
  return {
    async draft({ goalId, agentId, text }) {
      await begin(goalId, agentId, text)
      const stopped = () => new HttpError(409, 'conflict', 'The draft was stopped.')
      const mine = db.read((sqlite) => openStep(sqlite, goalId))
      if (!mine) throw stopped()
      const look = () =>
        db.read((sqlite) => {
          const step = openStep(sqlite, goalId)
          return step?.n === mine.n ? step : null
        })
      let ended: () => void = () => undefined
      const over = new Promise<void>((resolve) => (ended = resolve))
      const quiet = ingest.onCommitted(() => {
        const step = look()
        if (step === null || step.state === 'ended') ended()
      })
      let late = false
      const timer = setTimeout(() => {
        late = true
        const run = db.tx((sqlite) => haltStep(sqlite, goalId))
        if (run) stop(run).catch(onError)
        ended()
      }, waitMs)
      try {
        kick()
        await over
        const step = look()
        const noDraft = (words: string) => new HttpError(502, 'no_draft', words)
        if (late) throw noDraft('The draft took too long, so Score stopped it. Try again.')
        if (step === null) throw stopped()
        if (step.status !== 'completed' || step.reply === null) {
          const { turn_id: turnId } = step
          const why = turnId && db.read((sqlite) => runOfStep(sqlite, turnId)?.why)
          throw noDraft(why ? `There is no draft: ${short(why)}` : 'There is no draft. Try again.')
        }
        return step.reply
      } finally {
        clearTimeout(timer)
        quiet()
        db.tx((sqlite) => stepRead(sqlite, mine.n))
      }
    },
  }
}
