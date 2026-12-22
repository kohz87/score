import fc from 'fast-check'
import { expect, test } from 'vitest'
import { Places } from '../../src/runtimes/score/places.ts'
import type { ModelRequest } from '../../src/runtimes/score/types.ts'
import { AGENTS, closeAll, engineSuite } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { nothingOpen, shell, step, toolsWorld, type ToolsWorld } from './tools-loop-helpers.ts'

engineSuite()

const action = fc.record({
  do: fc.constantFrom('take', 'take', 'give', 'give', 'again', 'again', 'abort'),
  run: fc.nat({ max: 7 }),
})

test('R3-9b: places against a slow model: never too many, never one twice, first come first served', async () => {
  let waited = 0
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 3 }),
      fc.array(action, { maxLength: 40 }),
      async (size, actions) => {
        const places = new Places(size)
        const held = new Set<string>()
        let queue: string[] = []
        const stops = new Map<string, AbortController>()
        const came: string[] = []
        const left: string[] = []
        const [cameThen, leftThen]: [string[], string[]] = [[], []]
        for (const { do: what, run } of actions) {
          const id = `r${run}`
          if (what === 'take') {
            const got = held.has(id) || held.size < size
            expect(places.take(id)).toBe(got)
            if (got) held.add(id)
          } else if (what === 'give') {
            places.give(id)
            if (queue.includes(id)) leftThen.push(id)
            queue = queue.filter((each) => each !== id)
            if (held.delete(id) && queue.length > 0) {
              const next = queue.shift()!
              held.add(next)
              cameThen.push(next)
            }
          } else if (what === 'again' && !queue.includes(id)) {
            const stop = new AbortController()
            stops.set(id, stop)
            places.again(id, stop.signal).then(
              () => came.push(id),
              () => left.push(id),
            )
            if (held.has(id) || held.size < size) {
              held.add(id)
              cameThen.push(id)
            } else {
              waited += 1
              queue.push(id)
            }
          } else if (what === 'abort') {
            stops.get(id)?.abort(new Error('stopped'))
            if (queue.includes(id)) leftThen.push(id)
            queue = queue.filter((each) => each !== id)
          }
          expect(places.free()).toBe(size - held.size)
          if (queue.length > 0) expect(places.free()).toBe(0)
          await Promise.resolve()
          await Promise.resolve()
          expect([came, left]).toEqual([cameThen, leftThen])
        }
      },
    ),
    { numRuns: 300 },
  )
  expect(waited).toBeGreaterThan(50)
})

/** What the person wrote names the turn, and says what it does. */
const wordsOf = ({ messages }: ModelRequest): string[] => {
  const asked = messages.findLast((message) => message.role === 'user')!
  return asked.parts.map((part) => (part.kind === 'text' ? part.text : '')).join('').split(' ') // prettier-ignore
}

test('R3-9b: 20 turns on 8 places with waits, errors and Stops: at most 8 work, each ends, no place is lost', async () => {
  let [most, waits, tight] = [0, 0, 0]
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          kind: fc.constantFrom('asks', 'asks', 'asks', 'runs', 'breaks'),
          end: fc.constantFrom('yes', 'yes', 'no', 'stop'),
        }),
        { minLength: 20, maxLength: 20 },
      ),
      fc.array(fc.nat(), { minLength: 20, maxLength: 20 }),
      async (turns, order) => {
        const made: { world?: ToolsWorld } = {}
        const seenOf = () => made.world?.seen
        const tooMany: string[][] = []
        /** Those that called their model or began a tool since they were last over, or waiting for the person. */
        const busy = new Set<string>()
        const nowBusy = () => {
          for (const runId of busy)
            if (world.isOver(runId) || world.pending(runId).length > 0) busy.delete(runId)
          return busy.size
        }
        let events = 0
        const world: ToolsWorld = toolsWorld({
          point() {
            for (const each of seenOf()?.slice(events) ?? [])
              if (each.what === 'request' || each.what === 'start') busy.add(each.runId)
            events = seenOf()?.length ?? 0
            if (events === 0) return
            tight = Math.max(tight, nowBusy())
            if (busy.size > 8) tooMany.push([...busy])
          },
          script(_, request) {
            const [name, kind] = wordsOf(request)
            if (request.messages.at(-1)!.role === 'tool') return step('Done.')
            if (kind === 'breaks') throw new Error('broken')
            const command = kind === 'asks' ? 'rm -rf' : 'wait'
            return step('', shell(`${command} ${name}`), shell(`wait ${name} again`))
          },
        })
        made.world = world
        const runs: { runId: string; end: string; agentId: string }[] = []
        const answered = new Set<string>()
        let next = 0
        /** Turns that are neither over nor waiting for the person nor for a place. */
        const working = () => {
          const going = runs.filter(
            ({ runId }) => !world.isOver(runId) && world.status(runId) === 'running',
          )
          return going.length
        }
        for (let round = 0; ; round += 1) {
          if (round > 2000) throw new Error('A turn is stuck')
          while (next < turns.length && world.engine.hasPlace()) {
            const { kind, end } = turns[next]!
            const agentId = AGENTS[next % AGENTS.length]!
            runs.push({ runId: await world.start(agentId, `t${next} ${kind}`), end, agentId })
            next += 1
          }
          await tick(1)
          // Those with a tool open do work; so do those whose model was asked.
          const open = new Set<string>()
          for (const each of world.seen) {
            if (each.what === 'start') open.add(each.id)
            if (each.what === 'end') open.delete(each.id)
          }
          most = Math.max(most, open.size)
          expect(open.size).toBeLessThanOrEqual(8)
          const cards = world.pending().filter((card) => !answered.has(String(card['id'])))
          waits += cards.length
          if (cards.length > 0 && round % 2 === 0) {
            const card = cards[order[round % order.length]! % cards.length]!
            answered.add(String(card['id']))
            const run = runs.find(({ runId }) => runId === card['run_id'])!
            if (run.end === 'stop') void world.engine.stopRun(run)
            else {
              await world.gate.decide(String(card['id']), run.end === 'yes' ? 'once' : 'deny')
              await world.gate.outbox.runOnce()
            }
          }
          if (
            next === turns.length &&
            working() === 0 &&
            runs.every((run) => world.isOver(run.runId))
          )
            break
        }
        await tick(4)
        nothingOpen(world.db)
        expect(world.wrong).toEqual([])
        expect(tooMany).toEqual([])
        // Every answered turn went on: its command ran, and after a "yes" the one that was asked about.
        turns.forEach(({ kind, end }, i) => {
          const started = world.starts().filter((command) => command.split(' ').includes(`t${i}`))
          const wanted =
            kind === 'breaks' ? 0 : kind === 'runs' ? 2 : { yes: 2, no: 1, stop: 0 }[end]!
          expect(started).toHaveLength(wanted)
        })
        // All eight places are there again, and no more.
        for (let i = 0; i < 8; i += 1) {
          expect(world.engine.hasPlace()).toBe(true)
          await world.start('lead', `again${i} asks`)
          await tick(0)
        }
        await world.engine.close()
        await closeAll()
      },
    ),
    { numRuns: 12 },
  )
  expect(most).toBeGreaterThan(4)
  // All eight were really in use, so a ninth would have been seen.
  expect(tight).toBe(8)
  expect(waits).toBeGreaterThan(50)
}, 60_000)
