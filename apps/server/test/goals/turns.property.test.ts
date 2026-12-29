import fc from 'fast-check'
import { goalTurns } from '@score/contract'
import { expect, test, vi } from 'vitest'
import { TOO_FAST } from '../../src/runtimes/coding/launch-pace.ts'
import { MOST_REPEATS, MOST_STEPS } from '../../src/domain/goals/work/brake.ts'
import { saveCodingQuota } from '../../src/runtimes/coding/store.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { COUNTS, noteMemory, turnsDone } from '../../src/domain/goals/work/store.ts'
import { block, said, seen, world, type End, type World } from './work-helpers.ts'

// Decision 257: the number of turns on the card is true for every goal, and no goal goes on for ever by itself.

vi.setConfig({ testTimeout: 180_000 })

const failed = (error: string): End => ({ status: 'failed', error, reply: '' })
const give = (w: World, to: string[]): End => {
  const asks = to.filter((one) => one !== w.now()!.agent).map((one) => ({ action: 'ask', to: one, question: 'Look at it.' })) // prettier-ignore
  return { changes: true, reply: `Here.${asks.length ? block('action', asks) : said('Did it.')}` }
}
const ENDS: Record<string, (w: World) => End> = {
  'to birch': (w) => give(w, ['birch']),
  'to cedar': (w) => give(w, ['cedar']),
  'to all': (w) => give(w, ['atlas', 'birch', 'cedar']),
  done: () => ({ changes: true }),
  'nothing new': () => ({ reply: said('Nothing new.') }),
  empty: () => ({ reply: '' }),
  asks: () => ({ reply: said('', { ask: 'May I?' }) }),
  'out of time': () => failed('Stopped after 30 minutes'),
  'out of time, changed': () => ({ ...failed('Stopped after 30 minutes'), changes: true }),
  'out of time, answered': () => ({ ...failed('Stopped after 30 minutes'), reply: 'Half of it.' }),
  fails: () => failed('It broke.'),
  cancelled: () => ({ status: 'cancelled', reply: 'Half a' }),
  'too fast': () => failed(TOO_FAST),
  'no memory': (w) => (noteMemory(w.sqlite, w.id, 'Too little memory.'), {}),
  'no memory, changed': (w) => (noteMemory(w.sqlite, w.id, 'Too little memory.'), { changes: true }), // prettier-ignore
}
const LIMIT = 'You’ve hit your usage limit.'
/** The plan is used up for five minutes. Not among what goes on for ever: whoever waits for the plan waits as long as it takes. */
const WAITS = {
  'plan used up': (w: World): End => {
    const at = (ms: number) => new Date(w.clock.at + ms).toISOString()
    const windows = [{ name: '5 hours' as const, usedPercent: 100, resetsAt: at(300_000) }]
    saveCodingQuota(w.sqlite, w.now()!.agent, { runtime: 'codex', source: 'log', seenAt: at(0), windows }) // prettier-ignore
    return failed(LIMIT)
  },
}
const ALL = { ...ENDS, ...WAITS }
const PRESSES: Record<string, (w: World) => unknown> = {
  stop: (w) => w.stop(),
  words: (w) => w.say('And this'),
  restart: (w) => w.restart(),
  trouble: (w) =>
    Object.assign(w.copy, { trouble: w.copy.trouble ? null : 'A merge stands open.' }),
}

test('counted turns never pass the card’s number, all turns stay bounded, and it ends or waits for the person', async () => {
  const reached = new Set<string>()
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 3 }),
      fc.subarray(['birch', 'cedar']),
      fc.array(fc.constantFrom(...Object.keys(ALL), ...Object.keys(PRESSES)), { maxLength: 40 }),
      // What they go on doing for ever afterwards.
      fc.array(fc.constantFrom(...Object.keys(ENDS)), { minLength: 1, maxLength: 3 }),
      async (rounds, added, acts, always) => {
        const w = await world({ added, end: { kind: 'rounds', rounds }, goOnAfterReset: true })
        const agents = 1 + added.length
        let presses = 0
        try {
          const state = () => seen(w).view.state
          const check = () => {
            const { round } = goalRow(w.sqlite, w.id)
            const counted = Array.from({ length: round }, (_, n) => turnsDone(w.sqlite, { id: w.id, round: n + 1 })) // prettier-ignore
            const all = counted.reduce((sum, n) => sum + n, 0)
            expect(all).toBeLessThanOrEqual(goalTurns(rounds, agents))
            for (const n of counted) expect(n).toBeLessThanOrEqual(goalTurns(1, agents))
            const ended = (error: string) => Number(w.sqlite.prepare('SELECT count(*) AS n FROM runs WHERE error = ? AND id LIKE ?').get(error, `run-${w.id}-%`)!['n']) // prettier-ignore
            const waited = ended(LIMIT)
            const moved = Number(w.sqlite.prepare(`SELECT count(*) AS n FROM goal_steps s WHERE goal_id = ? AND worth = 'moved' AND NOT (${COUNTS})`).get(w.id)!['n']) // prettier-ignore
            const repeats = MOST_REPEATS * agents * (rounds + presses)
            const inVain = w.begun.length - ended(TOO_FAST) - waited - moved
            expect(inVain).toBeLessThanOrEqual(goalTurns(rounds, agents) + repeats)
            expect(w.begun.length - waited).toBeLessThanOrEqual(MOST_STEPS * (rounds + presses))
          }
          const act = async (name: string) => {
            await (name in ALL ? w.end(ALL[name as keyof typeof ALL]!(w)) : PRESSES[name]!(w))
            // Whatever short wait there is, is over.
            w.clock.at += 10 * 60_000
            await w.look()
            check()
          }
          for (const name of acts) {
            if (state() === 'ended') break
            if (state() === 'paused') {
              presses += 1
              await w.goOn()
            }
            if (state() === 'running') await act(name)
          }
          for (let n = 0; n < 400 && state() === 'running'; n += 1)
            await act(always[n % always.length]!)
          expect(['paused', 'ended']).toContain(state())
          reached.add(`${state()}${seen(w).view.paused?.reason ?? ''}`)
          // The person alone can't make it more than the card says either.
          for (let n = 0; n < 60 && state() !== 'ended'; n += 1) {
            if (state() === 'running') await act('done')
            else {
              presses += 1
              await w.goOn()
            }
          }
          expect(state()).toBe('ended')
          expect(w.errors).toEqual([])
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 60 },
  )
  expect([...reached]).toEqual(expect.arrayContaining(['ended', 'pausedbrake']))
})
