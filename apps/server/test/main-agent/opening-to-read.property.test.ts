import { openingWords } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { markStrangers } from '../../src/domain/connector-sign-in/strangers.ts'
import { taskAction } from '../../src/domain/score-tasks/actions.ts'
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import { openingToRead } from '../../src/domain/score-tasks/waiting.ts'
import { homeWorld } from './helpers.ts'

// The card shows exactly what the agent then gets, whatever stands on the task and on those before it; what agents wrote after words
// from outside is marked, and the person's own words never are. Each part says whose it is, so that the page need not guess: what is
// Score's own is so marked, and nothing that anybody else wrote is.

const words = fc.stringMatching(/^[a-z]{3,8}$/)
const met = { marked: 0, notes: 0, comments: 0, changed: 0 }

test('what the person reads before Start is what the agent is told', async () => {
  await fc.assert(
    fc.asyncProperty(
      words,
      fc.array(fc.record({ note: words, outside: fc.boolean() }), { maxLength: 3 }),
      fc.array(fc.record({ by: fc.constantFrom('you', 'reviewer'), text: words }), { maxLength: 4 }), // prettier-ignore
      fc.boolean(),
      fc.boolean(),
      async (body, before, comments, marked, late) => {
        const w = homeWorld()
        w.engine('score')
        try {
          const parents: string[] = []
          for (const { note, outside } of before) {
            const { id } = w.create({ wanted: false })
            w.act(id, 'complete', `NOTE ${note}`)
            // It was worked on: one that never began and holds such words has no second start.
            w.db.sqlite.prepare('UPDATE score_tasks SET tries = 1 WHERE id = ?').run(id)
            if (outside) w.db.tx((tx) => markStrangers(tx, { kind: 'task', id }))
            parents.push(id)
          }
          const { id } = w.create({ body: `BODY ${body}`, origin: 'agent', createdBy: 'lead', wanted: false, asksStart: 'outside', dependsOn: parents, depth: 1 }) // prettier-ignore
          for (const { by, text } of comments)
            w.db.tx((tx) =>
              taskAction(
                tx,
                { taskId: id, action: 'comment', text: `SAID ${text}`, author: by },
                w.tick(),
              ),
            )
          if (marked) w.db.tx((tx) => markStrangers(tx, { kind: 'task', id }))
          const read = () => openingToRead(w.db.sqlite, w.task(id), true)
          let seen = getTask(w.db.sqlite, id, w.tick())!.updatedAt
          if (late && parents[0]) {
            // A task before it leaves something else: what was read before can't be started any more.
            w.act(parents[0], 'restart')
            w.act(parents[0], 'complete', 'NOTE other')
            const start = () => w.db.tx((tx) => taskAction(tx, { taskId: id, action: 'start', seen }, w.tick())) // prettier-ignore
            expect(start).toThrow(/changed since you read it/)
            seen = getTask(w.db.sqlite, id, w.tick())!.updatedAt
            met.changed += 1
          }
          const opening = read()
          for (const { kind, by, task, text, lead, quoted, outside } of opening) {
            if (kind === 'note') {
              const from = before[Number(task!.key.slice(2)) - 1]!
              expect({ by, quoted, outside }).toEqual({ by: 'builder', quoted: true, outside: from.outside }) // prettier-ignore
              met.notes += 1
            } else if (kind === 'comment')
              expect([quoted, outside]).toEqual(by === 'you' ? [false, false] : [true, marked])
            else if (kind === 'score') expect(outside).toBe(false)
            else expect(outside).toBe(marked)
            expect(kind === 'score').toBe(!/NOTE|BODY|SAID/.test(text) && kind !== 'title')
            expect(lead).not.toMatch(/NOTE|BODY|SAID/)
          }
          expect(opening.filter(({ kind }) => kind === 'note')).toHaveLength(parents.length)
          if (opening.some(({ outside }) => outside)) met.marked += 1
          met.comments += comments.length
          w.db.tx((tx) => taskAction(tx, { taskId: id, action: 'start', seen }, w.tick()))
          await w.wake()
          const { input } = w.db.sqlite.prepare('SELECT input FROM message_runs WHERE chain_id = ?').get(w.task(id).message_id)! // prettier-ignore
          expect(openingWords(opening)).toBe(input)
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 80 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 120_000)
