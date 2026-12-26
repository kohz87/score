import fc from 'fast-check'
import { expect, test } from 'vitest'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import { originOfTurn } from '../../src/domain/work/origin.ts'
import { startWork } from '../../src/domain/work/start-work.ts'
import { HttpError } from '../../src/errors.ts'
import type { Running } from '../domain/exchange-harness.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import { homeWorld } from './helpers.ts'

// RT.U5-6 (2): decision 200 has no way round by way of tasks. A program on the person's own plan works on a task only when a person
// began that work or pressed Start on it, over every way a task can start. The test keeps its own account of who began what.

const CODERS = ['codex-one', 'claude-one']
const nth = fc.nat({ max: 5 })
const to = fc.constantFrom(...CODERS, ...CODERS, 'reviewer')
const of = <T extends string>(name: T) => fc.constant(name)
const op = fc.oneof(
  { weight: 3, arbitrary: fc.record({ do: of('person'), to, start: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ do: of('plan'), to }) },
  { weight: 4, arbitrary: fc.record({ do: of('ask') }) },
  // Work that a schedule, a trigger, an app, or the main agent's own looking around began.
  { weight: 5, arbitrary: fc.record({ do: of('other'), kind: fc.constantFrom('schedule', 'trigger', 'app', 'look') }) }, // prettier-ignore
  { weight: 12, arbitrary: fc.record({ do: of('give'), i: nth, to, how: fc.constantFrom('give', 'make', 'make') }) }, // prettier-ignore
  { weight: 7, arbitrary: fc.record({ do: of('end'), i: nth, done: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ do: of('press'), i: nth }) },
  { weight: 2, arbitrary: fc.record({ do: of('again'), i: nth }) },
  { weight: 1, arbitrary: fc.record({ do: of('restart') }) },
)
const met = { byPerson: 0, waits: 0, pressed: 0, chained: 0, refused: 0 }

test('U5-6c: no program on the person’s own plan works on a task that no person began, whatever made it', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 10, maxLength: 45, size: 'max' }), async (ops) => {
      const w = homeWorld()
      w.engine('score')
      const { sqlite } = w.db
      const listed = sqlite.prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)')
      for (const [id, engine] of [
        ['codex-one', 'codex'],
        ['claude-one', 'claude-code'],
      ] as const) {
        storeAgent(w.db, id, engine)
        listed.run(id, JSON.stringify({ runtime: engine }))
        sqlite
          .prepare(
            "INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES (?, ?, 'ready')",
          ) // prettier-ignore
          .run(id, crypto.randomUUID())
      }
      const at = <T>(list: T[], i: number): T | undefined => list[i % Math.max(1, list.length)]
      /** By message a chain goes back to: whether a person began it. */
      const chains = new Map<string, boolean>()
      /** By task: whether its work is a person's. */
      const personal = new Map<string, boolean>()
      const chainOf = (turn: Running) =>
        String(sqlite.prepare('SELECT chain_id FROM message_runs WHERE turn_id = ?').get(turn.turnId)!['chain_id']) // prettier-ignore
      const isPersons = (chain: string): boolean => {
        const task = sqlite.prepare('SELECT task_id AS id FROM task_openings WHERE message_id = ?').get(chain) // prettier-ignore
        return task ? personal.get(String(task['id']))! : (chains.get(chain) ?? false)
      }
      const seen = new Set<string>()
      const check = () => {
        for (const row of sqlite
          .prepare(
            "SELECT turn_id AS turn, chain_id AS chain FROM message_runs WHERE agent_id IN ('codex-one', 'claude-one')",
          ) // prettier-ignore
          .all()) {
          const turn = String(row['turn'])
          if (seen.has(turn)) continue
          seen.add(turn)
          expect(isPersons(String(row['chain'])), 'a program works on what no person began').toBe(true) // prettier-ignore
          // The runtime's own gate reads it the same way, so it doesn't refuse what a person did begin.
          expect(originOfTurn(sqlite, turn)).toBe('person')
          met.byPerson += 1
        }
      }
      let calls = 0
      try {
        for (const one of ops) {
          w.dispatch()
          if (one.do === 'person')
            personal.set(w.create({ assignee: one.to, wanted: one.start }).id, true)
          else if (one.do === 'plan')
            personal.set(w.create({ assignee: one.to, origin: 'plan' }).id, true)
          else if (one.do === 'ask') chains.set(w.talk('lead', 'Do it'), true)
          else if (one.do === 'other') {
            const kind = one.kind === 'app' || one.kind === 'look' ? 'trigger' : one.kind
            const call = {
              ...{ kind: kind as 'trigger', startedBy: `t${(calls += 1)}`, callId: `c${calls}` },
              ...{ roomId: one.kind === 'look' ? w.home.roomId : 'team', agentId: 'lead' },
              ...{ title: 'By itself', opening: 'Look around', spendCapUsd: null },
              source: { app: 'Test', ref: 'x', title: null, link: null, triggerId: `t${calls}`, missing: [] }, // prettier-ignore
            }
            const kinds = { [kind]: { wanted: () => ({ agentId: 'lead', spendCapUsd: null }), started: () => [], dropped: () => [] } } // prettier-ignore
            try {
              const { messageId } = w.db.tx((tx) => startWork(tx, call, w.tick(), { kinds }))
              chains.set(messageId, false)
            } catch (error) {
              // A group chat has one job at a time.
              if (!(error instanceof HttpError)) throw error
            }
          } else if (one.do === 'give') {
            const turn = at(
              w.active().filter(({ agentId }) => !CODERS.includes(agentId)),
              one.i,
            )
            if (!turn) continue
            const before = new Set(w.tasks().map(({ id }) => id))
            const args = one.how === 'give' ? { title: 'Look', agentId: one.to } : { title: 'Look', assignee: one.to } // prettier-ignore
            const made = await w[one.how as 'give'](turn, args)
            const whose = isPersons(chainOf(turn))
            // Also the card of a refused one.
            for (const { id } of w.tasks()) if (!before.has(id)) personal.set(id, whose)
            if (typeof made === 'string') met.refused += 1
            else {
              if (!whose && CODERS.includes(one.to)) {
                expect(made.startsByItself).toBe(false)
                met.waits += 1
              }
              if (whose && w.task(made.id).depth > 1) met.chained += 1
            }
          } else if (one.do === 'end') {
            const turn = at(w.active(), one.i)
            if (turn) w.end(turn, 'completed', one.done ? 'Good.\nTASK DONE' : 'Hm.')
          } else if (one.do === 'press' || one.do === 'again') {
            const task = at(w.tasks(), one.i)
            if (!task) continue
            try {
              // By its HTTP route only the person does this; no agent has a tool for it.
              w.act(task.id, one.do === 'press' ? 'start' : 'restart')
              personal.set(task.id, true)
              met.pressed += 1
            } catch (error) {
              if (!(error instanceof HttpError)) throw error
            }
          } else await w.restart()
          await w.wake()
          check()
        }
        for (let round = 0; round < 60; round += 1) {
          await w.wake()
          check()
          const turns = [...w.dispatch(), ...w.active()]
          if (!turns[0]) break
          w.end(turns[0], 'completed', 'TASK DONE')
        }
        w.db.tx((tx) => chooseMain(tx, null, w.tick()))
        await w.wake()
        check()
        expect(w.errors).toEqual([])
      } finally {
        await w.close()
      }
    }),
    { numRuns: 120 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 180_000)
