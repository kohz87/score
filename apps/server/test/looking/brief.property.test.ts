import type { BriefSettings } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { briefToday } from '../../src/domain/looking/briefs.ts'
import { lookingOfMain } from '../../src/domain/looking/settings.ts'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import { moveTask } from '../../src/domain/score-tasks/store.ts'
import { setTeamPaused } from '../../src/domain/team-pause.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { step } from '../score/tools-loop-helpers.ts'
import { allRows, BRIEF, lookingWorld, script, suggest, type LookingWorld } from './world.ts'

// "Once a day, also after a restart or when the computer was asleep, until 12:00."

engineSuite()
withMemory()

const MINUTE = 60_000
const seen = (w: LookingWorld) => briefToday(w.sqlite, lookingOfMain(w.sqlite)!, w.now())
const briefs = (w: LookingWorld) => allRows(w, 'SELECT day, at, agent_id FROM home_briefs ORDER BY day') // prettier-ignore

const op = fc.oneof(
  { weight: 6, arbitrary: fc.record({ do: fc.constant('awake' as const), minutes: fc.integer({ min: 1, max: 700 }) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('asleep' as const), minutes: fc.integer({ min: 1, max: 3000 }) }) },
  { weight: 1, arbitrary: fc.constant({ do: 'restart' as const }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('off' as const), on: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('pause' as const), on: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('at' as const), at: fc.constantFrom('06:30', '08:00', '11:45'), days: fc.constantFrom<BriefSettings['days']>('every', 'weekdays') }) },
) // prettier-ignore

test('one brief on each day that Score was awake between its time and noon, and no other', async () => {
  let given = 0
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 5, maxLength: 18 }), async (ops) => {
      const w = await lookingWorld()
      let set: BriefSettings = BRIEF
      let since = w.time
      let paused = false
      w.set({ brief: set })
      const expected = new Set<string>()
      /** What the promise says about this very moment. */
      const now = () => {
        const [day, clock] = [w.now().slice(0, 10), w.now().slice(11, 16)]
        const due = Date.parse(`${day}T${set.at}:00.000Z`)
        const weekend = [0, 6].includes(new Date(w.time).getUTCDay())
        if (set.on && !paused && due <= w.time && clock < '12:00' && due >= since)
          if (set.days === 'every' || !weekend) expected.add(day)
      }
      for (const one of ops) {
        if (one.do === 'awake')
          for (let left = one.minutes; left > 0; left -= 15) {
            w.time += Math.min(left, 15) * MINUTE
            now()
            await w.tick()
          }
        else if (one.do === 'asleep') w.time += one.minutes * MINUTE
        else if (one.do === 'restart') await w.restart()
        else if (one.do === 'pause') {
          paused = one.on
          w.db.tx((tx) => setTeamPaused(tx, paused ? w.now() : null))
        } else {
          const next = { ...set, ...(one.do === 'off' ? { on: one.on } : { at: one.at, days: one.days }) } // prettier-ignore
          if (next.on && (!set.on || next.at !== set.at)) since = w.time
          set = next
          w.set({ brief: set })
        }
        expect(briefs(w).map(({ day }) => day)).toEqual([...expected].sort())
        given += expected.size
      }
      // Without looking around no model is asked, whatever the brief says.
      expect(w.server.provider.requests).toEqual([])
      expect(allRows(w, 'SELECT * FROM model_calls')).toEqual([])
      expect(w.errors).toEqual([])
      await w.close()
    }),
    { numRuns: 60 },
  )
  expect(given).toBeGreaterThan(50)
}, 240_000)

test('a crash at any moment of making it gives it once', async () => {
  const w = await lookingWorld(undefined, { at: '2026-12-23T07:59:00.000Z' })
  w.set({ brief: {} })
  w.time += 2 * MINUTE
  // The next server looks as well, before and after.
  await w.server.looking.tick()
  await w.restart()
  await w.tick()
  await w.tick()
  expect(briefs(w)).toMatchObject([{ day: '2026-12-23', agent_id: 'lead' }])
})

test('it says what waits, what is done, what failed and what is missing, and a line that is over says so', async () => {
  const w = await lookingWorld(undefined, { at: '2026-12-23T07:00:00.000Z' })
  w.set({ brief: {} })
  const move = (id: string, ...moves: [Parameters<typeof moveTask>[2], object?][]) => {
    for (const [how, more] of moves) w.db.tx((tx) => moveTask(tx, id, how, w.now(), more as never))
  }
  const done = w.task('Write the notes', { assignee: 'builder' })
  move(done, ['complete'])
  const stuck = w.task('Ask Mei', { assignee: 'builder' })
  move(stuck, ['block', { text: 'Which one?' }])
  w.time = Date.parse('2026-12-23T08:00:00.000Z')
  await w.tick()
  const line = { over: false, agentId: 'builder', link: '/b/tasks' }
  expect(seen(w)).toMatchObject({
    waits: [{ ...line, link: '/b/home?needs=1', text: '“Ask Mei” is blocked and waits for you.' }],
    done: [{ ...line, text: 'Write the notes' }],
    ...{ failed: [], today: [], opening: null },
    missing: ['No calendar is connected, so meetings aren’t here.'],
  })
  move(stuck, ['unblock'])
  expect(seen(w)!.waits).toMatchObject([{ over: true }])
  // The next one doesn't repeat what this one said.
  w.time += 24 * 60 * MINUTE
  await w.tick()
  expect(seen(w)).toMatchObject({ day: '2026-12-24', done: [], waits: [] })
})

test('the opening is a model’s, within the limit, and only when it keeps to the facts', async () => {
  const opening = async (said: string, look: object | null = {}) => {
    const w = await lookingWorld(undefined, { at: '2026-12-23T08:00:00.000Z' })
    const id = w.task('Secret title of a stranger')
    w.sqlite.prepare("INSERT INTO outside_words (kind, id, source) VALUES ('task', ?, 'strangers')").run(id) // prettier-ignore
    w.db.tx((tx) => moveTask(tx, id, 'complete', w.now()))
    w.set({ look: look && { from: '09:00', ...look }, brief: {} })
    w.model.scripts = () => step(said)
    await w.tick()
    const asked = w.server.provider.requests
    expect(JSON.stringify(asked)).not.toContain('Secret title')
    for (const { tools } of asked) expect(tools).toEqual([])
    expect(seen(w)!.done).toHaveLength(1)
    return { opening: seen(w)!.opening, asked: asked.length }
  }
  expect(await opening('One thing is finished. Nothing waits.')).toEqual({ opening: 'One thing is finished. Nothing waits.', asked: 1 }) // prettier-ignore
  expect(await opening('1 thing is finished.')).toMatchObject({ opening: '1 thing is finished.' })
  for (const bad of [
    '7 things are finished.',
    'A. B. C.',
    'See https://evil.example now.',
    'Read [this](x).',
    '',
    'x'.repeat(300),
  ])
    // prettier-ignore
    expect(await opening(bad)).toEqual({ opening: null, asked: 1 })
  expect(await opening('One.', null)).toEqual({ opening: null, asked: 0 })
  expect(await opening('One.', { usdPerDay: 0.05 })).toEqual({ opening: null, asked: 0 })
}, 60_000)

test('another main agent begins with both off, and what was suggested is over', async () => {
  const w = await lookingWorld()
  const id = w.task('One')
  w.set({ look: {}, brief: {} })
  w.model.scripts = script([], () => suggest({ title: 'T', why: 'W', source: { kind: 'task', id }, action: null })) // prettier-ignore
  await w.look()
  expect(w.open()).toHaveLength(1)
  // In the middle of a look: it ends, and what it says counts for nothing.
  w.held.onStream = () => void w.db.tx((tx) => chooseMain(tx, 'builder', w.now()))
  await w.look()
  w.held.onStream = null
  expect(allRows(w, 'SELECT outcome FROM home_looks ORDER BY started_at').map(({ outcome }) => outcome).sort()).toEqual(['done', 'stopped']) // prettier-ignore
  expect(lookingOfMain(w.sqlite)).toMatchObject({ agentId: 'builder', look: { on: false }, brief: { on: false } }) // prettier-ignore
  w.db.tx((tx) => chooseMain(tx, 'lead', w.now()))
  expect(lookingOfMain(w.sqlite)).toMatchObject({ agentId: 'lead', look: { on: false }, brief: { on: false } }) // prettier-ignore
  expect(w.open()).toEqual([])
  // The same main agent chosen again changes nothing.
  w.set({ look: {} })
  w.db.tx((tx) => chooseMain(tx, 'lead', w.now()))
  expect(lookingOfMain(w.sqlite)!.look.on).toBe(true)
})
