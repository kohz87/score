import { APP_TASK_MOVES } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { taskAction, type TaskActionName } from '../../src/domain/score-tasks/actions.ts'
import { ASKS_START } from '../../src/domain/score-tasks/needs.ts'
import { patchTask, type NewTask } from '../../src/domain/score-tasks/store.ts'
import { openingToRead } from '../../src/domain/score-tasks/waiting.ts'
import { projectedTasks } from '../../src/domain/tasks.ts'
import { HttpError } from '../../src/errors.ts'
import { possible } from '../../src/phone/api/task-moves.ts'
import { taskWorld } from '../score/tasks-at-work-helpers.ts'

// PLAN RT.A4, after its review: in whatever order the person presses on the phone and on the web, work that they didn't write, or that
// holds words from outside, begins only after a Start that was signed on the phone or pressed on the web below the whole text.

const ACTIONS = ['start', 'start_now', 'unblock', 'complete', 'leave', 'answer', 'request_changes', 'reopen', 'restart', 'block', 'schedule', 'request_review'] as const // prettier-ignore
const When = fc.constantFrom('now' as const, 'wait' as const, 'myself' as const)
const Op = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant('phone' as const), action: fc.constantFrom(...APP_TASK_MOVES), when: When }) }, // prettier-ignore
  { weight: 5, arbitrary: fc.record({ do: fc.constant('web' as const), action: fc.constantFrom(...ACTIONS) }) }, // prettier-ignore
  { weight: 1, arbitrary: fc.record({ do: fc.constant('webWhen' as const), when: When }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constantFrom('signed' as const, 'signed' as const, 'read' as const, 'readWhen' as const) }) }, // prettier-ignore
  { weight: 1, arbitrary: fc.record({ do: fc.constantFrom('comment' as const, 'wake' as const) }) },
)
const Made = fc.record({
  origin: fc.constantFrom('person' as const, 'agent' as const, 'plan' as const, 'hermes' as const),
  ...{ asks: fc.constantFrom(null, ...ASKS_START), wanted: fc.boolean(), timed: fc.boolean() },
  ...{ marked: fc.boolean(), after: fc.constantFrom('none', 'plain', 'marked') },
})
const MAKER = { person: 'you', agent: 'lead', plan: 'you', hermes: 'score' }

test('no order of moves starts such work without the finger or the web’s text', async () => {
  const met = { signed: 0, read: 0, refused: 0, begun: 0, held: 0 }
  await fc.assert(
    fc.asyncProperty(Made, fc.array(Op, { minLength: 2, maxLength: 14 }), async (made, ops) => {
      const w = taskWorld()
      const { sqlite } = w.db
      const later = new Date(Date.parse(w.tick()) + 86_400_000).toISOString()
      const whenOf = (kind: 'now' | 'wait' | 'myself') => (kind === 'wait' ? { kind, at: later } : { kind }) // prettier-ignore
      const mark = (id: string) =>
        void sqlite.prepare("INSERT INTO outside_words (kind, id, source) VALUES ('task', ?, 'web') ON CONFLICT DO NOTHING").run(id) // prettier-ignore
      try {
        const before = made.after === 'none' ? null : w.create({ wanted: false }).id
        if (before !== null) {
          w.act(before, 'complete', 'What came out')
          if (made.after === 'marked') mark(before)
        }
        const agent = made.origin === 'agent'
        const asks = agent ? made.asks : null
        // Hermes' copies start nothing; a plan's step was started with its plan.
        const wanted = made.origin === 'plan' || (made.origin !== 'hermes' && asks === null && made.wanted) // prettier-ignore
        const { id } = w.create({
          ...{ title: 'It', body: 'Words', createdBy: MAKER[made.origin], wanted },
          origin: made.origin as NewTask['origin'],
          ...(agent ? { depth: 1 } : {}),
          ...(asks === null ? {} : { asksStart: asks }),
          when: { ...(made.timed ? { at: later } : {}), ...(before ? { after: [before] } : {}) },
        })
        if (made.marked && made.origin !== 'person') mark(id)
        const outside = () => openingToRead(sqlite, w.task(id), true).some((part) => part.outside)
        /** Somebody said yes to it as it stands: at its making, or with a Start that counts. */
        let yes = wanted && !(agent && outside())
        for (const op of ops) {
          const was = w.task(id)
          const task = projectedTasks(sqlite, Date.parse(w.tick()), [id])[0]!
          const theirs = was.tries === 0 && (agent || outside())
          const now = w.tick()
          const act = (action: TaskActionName, seen?: string) =>
            void w.db.tx((tx) => taskAction(tx, { taskId: id, action, seen, ...(['answer', 'request_changes'].includes(action) ? { text: 'Go on' } : {}) }, now)) // prettier-ignore
          let counts = false
          try {
            if (op.do === 'wake') await w.wake()
            else if (op.do === 'comment') {
              // An agent that has read something writes on it.
              mark(id)
              w.db.tx((tx) => taskAction(tx, { taskId: id, action: 'comment', text: 'From the web', author: 'reviewer' }, now)) // prettier-ignore
              if (agent) yes &&= was.depth === 0
            } else if (op.do === 'phone') {
              const can = possible(sqlite, task)
              const move = can.moves.find(({ action }) => action === op.action)
              if (op.action === 'give' ? !can.edits.includes('when') : !move || move.asks === 'finger') continue // prettier-ignore
              if (op.action === 'stop') continue
              if (op.action === 'give')
                w.db.tx((tx) => patchTask(tx, id, { assignee: 'designer', when: whenOf(op.when), seen: was.updated_at }, now)) // prettier-ignore
              else act(op.action)
            } else if (op.do === 'web') act(op.action)
            else if (op.do === 'webWhen')
              w.db.tx((tx) => patchTask(tx, id, { when: whenOf(op.when) }, now))
            else if (op.do === 'readWhen') {
              counts = true
              w.db.tx((tx) => patchTask(tx, id, { when: { kind: 'now' }, seen: was.updated_at }, now)) // prettier-ignore
            } else {
              const late = task.need?.kind === 'late'
              if (op.do === 'signed' && !late && task.need?.kind !== 'start') continue
              counts = true
              act(late || was.status === 'blocked' ? 'unblock' : 'start', was.updated_at)
              met[op.do] += 1
            }
          } catch (error) {
            if (!(error instanceof HttpError)) throw error
            if (theirs && !counts) met.refused += 1
            continue
          }
          const is = w.task(id)
          if (counts) yes = true
          else if (theirs && !['wake', 'comment'].includes(op.do)) {
            const how = `${JSON.stringify(op)} on ${was.status} of ${JSON.stringify(made)}`
            // Neither wanted now, nor sooner than it was allowed to, nor taken from what asks when such words come.
            expect(is.wanted && !was.wanted, how).toBe(false)
            expect(
              is.wanted &&
                was.start_at !== null &&
                is.start_at === null &&
                ['todo', 'ready'].includes(is.status),
              how,
            ).toBe(false)
            expect(is.wanted && was.depth > 0 && is.depth === 0, how).toBe(false)
            met.held += 1
          }
          if (is.tries > was.tries) {
            met.begun += 1
            if (theirs) expect(yes, `it began: ${JSON.stringify([made, ops])}`).toBe(true)
          }
          if (is.tries > 0) break
        }
      } finally {
        await w.close()
      }
    }),
    { numRuns: 800 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(10)
}, 180_000)
