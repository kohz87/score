import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import { team } from './helpers.ts'
import { ask, said, seen, world, type World } from './work-helpers.ts'

// Decision 257: whoever leaves a room, and whenever, the goal there has one agent at work or waits for the person; nobody who has left
// gets another turn, nobody gets the goal but by the person's press, and it never pauses because of somebody who didn't start it.

vi.setConfig({ testTimeout: 120_000 })

const TEAM = ['atlas', 'birch', 'dune'] as const
const ACTS: Record<string, (w: World) => unknown> = {
  'asks birch': (w) => w.end({ changes: true, reply: ask('birch') }),
  'asks dune': (w) => w.end({ changes: true, reply: ask('dune') }),
  'asks atlas': (w) => w.end({ reply: ask('atlas') }),
  done: (w) => w.end({ changes: true }),
  'asks the person': (w) => w.end({ reply: said('', { ask: 'May I?' }) }),
  words: (w) => w.say('And this'),
  stop: (w) => w.stop(),
  'go on': (w) => w.goOn(),
  restart: (w) => w.restart(),
  'atlas leaves': (w) => w.leave('atlas'),
  'birch leaves': (w) => w.leave('birch'),
  'dune leaves': (w) => w.leave('dune'),
  'atlas takes over': (w) => w.takeOver('atlas'),
  'birch takes over': (w) => w.takeOver('birch'),
  'dune takes over': (w) => w.takeOver('dune'),
  'birch comes back': (w) =>
    w.change({ added: [...new Set([...seen(w).view.orders.added, 'birch'])] }),
}
const GONE = /is gone|no agent called/

test('whoever leaves, the goal goes on with those of the card or waits for the person', async () => {
  const reached = new Set<string>()
  storeAgent({ sqlite: team() } as ScoreDb, 'dune', 'codex')
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.oneof(
          { weight: 3, arbitrary: fc.constantFrom(...Object.keys(ACTS)) },
          // Else most of it would happen while the goal stands still.
          { weight: 2, arbitrary: fc.constantFrom('done', 'go on') },
          { weight: 1, arbitrary: fc.constantFrom('birch takes over', 'dune takes over') },
        ),
        { maxLength: 24 },
      ),
      async (acts) => {
        const w = await world(
          { text: 'Tidy it with @birch.', added: ['dune'], end: { kind: 'me' } },
          true,
          [],
          { members: [...TEAM] },
        )
        try {
          for (const act of acts) {
            const [{ length }, before] = [w.begun, seen(w).view]
            try {
              await ACTS[act]!(w)
            } catch (error) {
              if ((error as { status?: number }).status === undefined) throw error
            }
            const { view } = seen(w)
            const { room, state, orders, paused } = view
            // Never without anybody at work, and never two.
            const open = w.sqlite.prepare("SELECT count(*) AS n FROM message_runs WHERE state IN ('pending', 'active')").get()! // prettier-ignore
            expect(open['n']).toBe(state === 'running' ? 1 : 0)
            expect(paused?.note ?? '').not.toMatch(GONE)
            const leaver = / leaves$/.test(act) ? act.split(' ')[0] : null
            if (leaver !== null && leaver !== before.orders.starts && before.state === 'running') {
              expect(state).toBe('running')
              reached.add('went on')
            }
            if (view.round > before.round && !room!.left && view.agents.length < TEAM.length)
              reached.add('next round')
            const listed = view.agents.map(({ agentId }) => agentId)
            // A turn of this act was only given to somebody of the card as it stood before or after it.
            const allowed = [...before.agents.map(({ agentId }) => agentId), ...listed]
            for (const { agent } of w.begun.slice(length)) expect(allowed).toContain(agent)
            if (state === 'running') expect(listed).toContain(orders.starts)
            if (room!.left) {
              expect(paused).not.toBeNull()
              expect(listed).not.toContain(room!.left.agentId)
              reached.add('left')
            }
            if (orders.starts !== before.orders.starts) {
              expect(act).toMatch(/takes over$/)
              reached.add('taken over')
            }
          }
          await w.endGoal()
          expect([seen(w).view.state, w.now()]).toEqual(['ended', null])
          expect(w.errors).toEqual([])
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 200 },
  )
  expect([...reached].sort()).toEqual(['left', 'next round', 'taken over', 'went on'])
})
