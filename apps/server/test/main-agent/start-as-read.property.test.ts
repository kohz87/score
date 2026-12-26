import fc from 'fast-check'
import { expect, test } from 'vitest'
import { noteStrangers } from '../../src/domain/connector-sign-in/strangers.ts'
import { taskAction } from '../../src/domain/score-tasks/actions.ts'
import { patchTask } from '../../src/domain/score-tasks/store.ts'
import { HttpError } from '../../src/errors.ts'
import { homeWorld } from './helpers.ts'

// RT.U5-1: Start on Home, on several devices that each read the task at another moment, while it is changed, put back or deleted.

const device = fc.nat({ max: 2 })
const op = fc.oneof(
  { weight: 3, arbitrary: fc.record({ do: fc.constant('read' as const), device }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('start' as const), device }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('edit' as const), text: fc.string() }) },
  { weight: 1, arbitrary: fc.constantFrom({ do: 'wake' as const }, { do: 'archive' as const }) },
)
const met = { started: 0, again: 0, changed: 0, gone: 0 }

test('Start starts the version that was read and no other, and once', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 3, maxLength: 25 }), async (ops) => {
      const w = homeWorld()
      const { sqlite } = w.db
      try {
        w.engine('score')
        w.talk('lead', 'Do it')
        w.dispatch()
        w.db.tx((tx) => noteStrangers(tx, { jobId: w.home.jobId }))
        const made = await w.give(w.leads()!, { title: 'Look', agentId: 'builder', body: 'One' })
        if (typeof made === 'string') throw new Error(made)
        const words = () => {
          const row = sqlite.prepare('SELECT title, body, status, updated_at AS at FROM score_tasks WHERE id = ?').get(made.id)! // prettier-ignore
          return { text: `${row['title']}|${row['body']}`, at: String(row['at']), status: row['status'] } // prettier-ignore
        }
        const read = [words(), words(), words()]
        /** The words that were started; null while it waits. */
        let started: string | null = null
        for (const one of ops) {
          const now = w.tick()
          if (one.do === 'read') read[one.device] = words()
          else if (one.do === 'wake') await w.wake()
          else if (one.do === 'edit' || one.do === 'archive') {
            try {
              w.db.tx((tx) =>
                one.do === 'edit'
                  ? patchTask(tx, made.id, { body: one.text }, now)
                  : taskAction(tx, { taskId: made.id, action: 'archive' }, now),
              )
            } catch (error) {
              if (!(error instanceof HttpError)) throw error
            }
          } else {
            const before = words()
            const { at, text } = read[one.device]!
            let ok = true
            try {
              w.db.tx((tx) =>
                taskAction(
                  tx,
                  { taskId: made.id, action: 'start', from: 'needs_you', seen: at },
                  now,
                ),
              )
            } catch (error) {
              if (!(error instanceof HttpError)) throw error
              ok = false
            }
            if (before.status === 'archived') {
              expect(ok, 'a deleted one').toBe(false)
              met.gone += 1
            } else if (started !== null) met.again += 1
            else if (at === before.at) {
              expect(ok).toBe(true)
              expect(text).toBe(before.text)
              started = text
              met.started += 1
            } else {
              expect(ok, 'one that was changed since').toBe(false)
              met.changed += 1
            }
          }
          const begun = w.begun().find(({ id }) => id === made.id)?.n ?? 0
          expect(begun).toBeLessThanOrEqual(started === null ? 0 : 1)
        }
      } finally {
        await w.close()
      }
    }),
    { numRuns: 150 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 120_000)
