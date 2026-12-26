import fc from 'fast-check'
import { expect, test } from 'vitest'
import { stopTask } from '../../src/domain/score-tasks/stop.ts'
import { HttpError } from '../../src/errors.ts'
import { can, told, wordsTask } from './words-helpers.ts'

// Whatever happens to a task between two tries, all that was said on it since its agent last began stands in what the agent is
// told next, once, and nothing of what it has heard already.

const SAY = ['restart', 'request_changes', 'answer', 'comment'] as const
const STEPS = [
  ...[...SAY, ...SAY],
  ...(['edit', 'unblock', 'unblock', 'start', 'reopen', 'complete', 'block'] as const),
  ...(['can', 'can not', 'finish', 'ask', 'fail', 'finish', 'stop early', 'stop early'] as const),
] as const
const met = { heard: 0, several: 0, afterProblem: 0, notBegun: 0, edits: 0 }

test('words said since the agent last began reach it exactly once, in any order of presses', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('finish' as const, 'block' as const),
      fc.array(fc.constantFrom(...STEPS), { minLength: 5, maxLength: 40, size: 'max' }),
      async (first, steps) => {
        const { w, id } = await wordsTask(first)
        let [count, title, problem] = [0, 'Task', false]
        let waiting: string[] = []
        const heard: string[] = []
        const begin = () => w.dispatch().length > 0
        try {
          for (const step of steps) {
            const word = `<word ${(count += 1)}>`
            const tries = w.task(id).tries
            // Its turn begins now, unless the next step takes it back before that.
            if (w.status(id) === 'running' && step !== 'stop early' && begin()) {
              heard.push(...waiting)
              waiting = []
            }
            try {
              if (step === 'edit') {
                w.patch(id, { title: (title = `Title ${count}`) })
                met.edits += 1
              } else if (step === 'can' || step === 'can not') can(w, step === 'can')
              else if (step === 'stop early') {
                if (w.status(id) === 'running' && w.active().length === 0) {
                  w.db.tx((sqlite) => stopTask(sqlite, id, w.tick()))
                  met.notBegun += 1
                }
              } else if (step === 'finish' || step === 'ask' || step === 'fail') {
                const turn = w.active()[0]
                if (turn) {
                  if (step === 'finish') w.say(turn, 'finish', 'Here it is.')
                  if (step === 'ask') w.say(turn, 'block', 'Which one?', { question: true })
                  w.end(turn, step === 'fail' ? 'failed' : 'completed')
                }
              } else {
                const says = (SAY as readonly string[]).includes(step)
                w.act(id, step, says ? word : undefined)
                if (says) waiting.push(word)
              }
            } catch (error) {
              if (!(error instanceof HttpError)) throw error
            }
            await w.wake()
            if (w.status(id) === 'blocked' && waiting.length) problem = true
            if (w.task(id).tries === tries) continue
            const opening = told(w)
            for (const one of waiting) expect(opening.split(one), one).toHaveLength(2)
            for (const one of heard) expect(opening, one).not.toContain(one)
            expect(opening.startsWith(title)).toBe(true)
            if (waiting.length) met.heard += 1
            if (waiting.length > 1) met.several += 1
            if (waiting.length && problem) met.afterProblem += 1
            problem = false
          }
          expect(w.errors).toEqual([])
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 300 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(20)
}, 120_000)
