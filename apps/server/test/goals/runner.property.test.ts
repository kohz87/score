import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { AT, see } from './helpers.ts'
import { ask, block, said, seen, world, type End, type World } from './work-helpers.ts'

// Decision 241: any order of ends, stops, restarts and changes of the card gives one truthful end, and nothing works on a goal that
// may not.

vi.setConfig({ testTimeout: 120_000 })

const LOST = ' ended without a result Score can use (exit 0, only its answer was lost): Codex sent a record Score could not validate' // prettier-ignore
const ticks = { seen: [{ line: 'a', met: true, note: 'Seen' }] }
const ENDS: Record<string, End> = {
  done: {},
  changed: { changes: true },
  'nothing left': { reply: said('All there.', { nothing_left: true, ...ticks }) },
  'not met': { reply: said('No.', { seen: [{ line: 'a', met: false }] }) },
  'asks birch': { changes: true, reply: ask('birch') },
  'asks cedar': { reply: ask('cedar') },
  'asks atlas': { reply: ask('atlas') },
  'asks both': {
    reply: block('action', ['birch', 'cedar'].map((to) => ({ action: 'ask', to, question: '?' }))), // prettier-ignore
  },
  'asks birch twice': { reply: block('action', ['?', '!'].map((question) => ({ action: 'ask', to: 'birch', question }))) }, // prettier-ignore
  'asks the person': { reply: said('', { ask: 'May I?' }) },
  'met and not met': { reply: said('Hm.', { seen: [{ line: 'a', met: false }, { line: 'a', met: true }] }) }, // prettier-ignore
  'asks nobody known': { reply: ask('zoe') },
  fails: { status: 'failed', error: 'Broken', reply: '' },
  'answer lost': { status: 'failed', error: `Codex${LOST}`, reply: '' },
  'answer lost, may still run': { status: 'failed', error: `Codex${LOST}`, reply: '', unproven: true }, // prettier-ignore
  limit: { status: 'failed', error: 'You’ve hit your usage limit.', reply: '' },
  'cut off': { status: 'failed', error: 'Stopped after 30 minutes', reply: '' },
}
const PERSON: Record<string, (w: World) => unknown> = {
  stop: (w) => w.stop(),
  'go on': (w) => w.goOn(),
  end: (w) => w.endGoal(),
  words: (w) => w.say('And this'),
  async 'nothing new'(w) {
    for (let n = 0; n < 3; n += 1) await w.end({ reply: said('Nothing.') })
  },
  'with cedar': (w) => w.change({ added: ['birch', 'cedar'] }),
  'without cedar': (w) => w.change({ added: ['birch'] }),
  'other words': (w) => w.change({ text: `Tidy it ${w.begun.length} times.` }),
  'birch is removed': (w) => w.remove('birch'),
  'copy in trouble': (w) => void (w.copy.trouble = 'A merge isn’t finished.'),
  'copy in order': (w) => void (w.copy.trouble = null),
  'much later': (w) => ((w.clock.at += 60_000), w.look()),
  restart: (w) => w.restart(),
  later: (w) => ((w.clock.at += 20_000), w.settle()),
  'test breaks': (w) => w.fails.add('make test'),
  'test works': (w) => w.fails.clear(),
}
const changers = (w: World) =>
  w.sqlite.prepare('SELECT id FROM goal_parts WHERE goal_id = ? AND changed = 1').all(w.id).map(({ id }) => String(id)) // prettier-ignore
const step = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...Object.keys(ENDS)) },
  { weight: 1, arbitrary: fc.constantFrom(...Object.keys(PERSON)) },
)
const end = fc.constantFrom(
  { kind: 'rounds' as const, rounds: 3 },
  { kind: 'time' as const, at: new Date(Date.parse(AT) + 50_000).toISOString() },
  { kind: 'me' as const },
)

test('one truthful end state, one turn at a time, nobody from outside the list, nothing after Stop', async () => {
  const reached = new Set<string>()
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { maxLength: 25 }),
      end,
      fc.boolean(),
      async (steps, end, early) => {
        const w = await world({
          ...{ end, stopEarly: early },
          doneWhen: [see('a'), { id: 'c', kind: 'command', words: 'make test' }],
        })
        let changed: string[] = []
        let last = ''
        try {
          for (const name of steps) {
            const { length } = w.begun
            const before = seen(w).view
            try {
              await (ENDS[name] ? w.end(ENDS[name]) : PERSON[name]!(w))
            } catch (error) {
              // Refused by the card's own rules: "Go on" of what isn't paused, a change of what is over.
              if ((error as { status?: number }).status === undefined) throw error
            }
            const { view, work } = seen(w)
            reached.add(view.ended?.outcome ?? view.paused?.reason ?? view.state)
            const open = w.sqlite.prepare("SELECT count(*) AS n FROM message_runs WHERE state IN ('pending', 'active')").get()! // prettier-ignore
            // One writer at a time in a copy; and while the goal runs somebody is at work, so it never hangs.
            expect(open['n']).toBe(view.state === 'running' ? 1 : 0)
            // No other way in either: "Try again" is refused as long as the goal has the chat.
            const isOpen = ['waiting', 'running', 'paused'].includes(view.state)
            for (const agent of ['atlas', 'birch']) expect(w.retry(agent) !== null).toBe(isOpen)
            // Who changed something is known for good.
            const now = changers(w)
            for (const one of changed) expect(now).toContain(one)
            changed = now
            for (const { agent, goal } of w.begun.slice(length)) {
              expect(goal).toBe('running')
              expect(['atlas', 'birch', 'cedar']).toContain(agent)
            }
            // Only a question waits for an answer.
            if (view.paused?.reason === 'asks') expect(view.paused.note).toMatch(/ asks: /)
            // Nothing is tried again by itself without proof that it is over, or twice in a row.
            if (name === 'answer lost, may still run' && !steps.includes('birch is removed'))
              expect(w.begun).toHaveLength(length)
            if (
              name === 'answer lost' &&
              last === name &&
              end.kind !== 'time' &&
              !steps.includes('birch is removed')
            )
              // prettier-ignore
              expect(view.state).not.toBe('running')
            last = name
            // Its card still says who isn't there any more.
            if (before.state === 'ended' && name !== 'birch is removed')
              expect(view).toEqual(before)
            if (end.kind === 'rounds') expect(view.round).toBeLessThanOrEqual(3)
            // Every round that is over has its line, once, in order.
            const lines = w.notes().filter((round) => round !== null)
            expect(lines).toEqual(work.rounds.map(({ round }) => round))
            expect(new Set(lines).size).toBe(lines.length)
            expect(w.notes().filter((round) => round === null)).toHaveLength(view.state === 'ended' ? 1 : 0) // prettier-ignore
            // The time ends it only when a round has worked by the newest words.
            if (before.round > 0 && view.ended?.note?.startsWith('The time')) {
              const worked = w.sqlite.prepare("SELECT json_extract(o.orders, '$.text') AS text FROM goal_rounds r JOIN goal_orders o ON o.goal_id = r.goal_id AND o.n = r.orders_n WHERE r.goal_id = ? ORDER BY r.round DESC LIMIT 1").get(w.id)! // prettier-ignore
              expect(worked['text']).toBe(view.orders.text)
            }
            if (view.ended?.outcome === 'met') expect(view.lines.every(({ state }) => state === 'met' || state === 'says')).toBe(true) // prettier-ignore
          }
          await w.endGoal()
          const { view, work } = seen(w)
          expect([view.state, work.now, w.now()]).toEqual(['ended', null, null])
          expect(w.errors).toEqual([])
          // No round is left without an end.
          const left = w.sqlite.prepare('SELECT count(*) AS n FROM goal_rounds WHERE ended_at IS NULL AND goal_id = ?').get(w.id)! // prettier-ignore
          expect(left['n']).toBe(0)
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 150 },
  )
  // The commands above do reach all of them.
  expect([...reached].sort()).toEqual(['asks', 'brake', 'limit', 'met', 'not_met', 'problem', 'restart', 'running', 'step', 'you']) // prettier-ignore
})

test('who is not on the list of the round never gets a turn', async () => {
  const wish = fc.constantFrom('asks birch', 'asks cedar', 'asks both', 'done', 'with cedar', 'without cedar') // prettier-ignore
  await fc.assert(
    fc.asyncProperty(fc.array(wish, { maxLength: 20 }), async (steps) => {
      const w = await world({ end: { kind: 'me' } })
      try {
        for (const name of steps) {
          const { length } = w.begun
          await (ENDS[name] ? w.end(ENDS[name]) : PERSON[name]!(w))
          if (seen(w).view.state !== 'running') break
          const inForce = w.sqlite
            .prepare(
              'SELECT o.orders FROM goal_rounds r JOIN goal_orders o ON o.goal_id = r.goal_id AND o.n = r.orders_n WHERE r.goal_id = ? ORDER BY r.round DESC LIMIT 1',
            ) // prettier-ignore
            .get(w.id)!
          const { added } = JSON.parse(String(inForce['orders'])) as { added: string[] }
          for (const { agent } of w.begun.slice(length))
            expect(['atlas', ...added]).toContain(agent)
        }
      } finally {
        await w.close()
      }
    }),
    { numRuns: 60 },
  )
})
