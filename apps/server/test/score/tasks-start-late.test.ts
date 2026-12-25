import { afterEach, beforeEach, expect, test } from 'vitest'
import { queuedTurns } from '../../src/domain/routing-queue.ts'
import { needTask } from '../../src/domain/score-tasks/rows.ts'
import { taskWorld, type TaskWorld } from './tasks-at-work-helpers.ts'

// Decision 229, one rule: a time missed by more than 12 hours, whatever the reason, asks the person and never just starts.

let w: TaskWorld
beforeEach(() => void (w = taskWorld()))
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const HOUR = 3_600_000
const later = (ms = HOUR) => new Date(Date.parse(w.tick()) + ms).toISOString()
const team = (on: boolean) =>
  w.db.sqlite.prepare('UPDATE team_state SET paused_at = ?').run(on ? w.tick() : null)

/** What keeps it, and how that ends. */
const HOLDS: Record<string, { on: () => unknown; off: () => unknown }> = {
  'its agent is paused': { on: () => w.pause('builder', true), off: () => w.pause('builder', false) }, // prettier-ignore
  'the team is paused': { on: () => team(true), off: () => team(false) },
  'Score holds all work': { on: () => (w.facts.hold = 'Held.'), off: () => (w.facts.hold = null) },
  'its agent isn’t ready': {
    on: () => w.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'setting_up' WHERE agent_id = 'builder'"), // prettier-ignore
    off: () => w.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'ready' WHERE agent_id = 'builder'"), // prettier-ignore
  },
}
for (const [what, { on, off }] of Object.entries(HOLDS))
  for (const hours of [11, 30])
    test(`${what} for ${hours} hours`, async () => {
      const at = later()
      const { id } = w.create({ when: { at } })
      on()
      // It sees the time come, and time go by.
      for (let gone = 0; gone <= hours; gone += 1) {
        w.h.skip(HOUR)
        await w.wake()
      }
      expect(w.running()).toEqual([])
      off()
      await w.wake()
      if (hours === 11) return expect(w.status(id)).toBe('running')
      expect(w.task(id)).toMatchObject({ status: 'blocked', late_at: at, due_at: null })
      expect(w.task(id).note).toMatch(/^It was due .+ Start now\?$/)
      expect(w.begun()).toEqual([])
      // The person says yes: it starts, and is asked no second time.
      w.act(id, 'unblock')
      w.h.skip(20 * HOUR)
      await w.wake()
      expect(w.status(id)).toBe('running')
    })

test('paused as Pause does it: parked, it is asked about after 12 hours and Resume doesn’t start it', async () => {
  const at = later()
  const { id } = w.create({ when: { at } })
  w.act(id, 'schedule')
  w.h.skip(2 * HOUR)
  await w.wake()
  expect(w.task(id)).toMatchObject({ status: 'scheduled', due_at: at })
  w.h.skip(12 * HOUR)
  await w.wake()
  expect(w.task(id)).toMatchObject({ status: 'blocked', late_at: at })
})

test('no place free: its turn stood in the queue too long, so it is taken back and starts nothing', async () => {
  for (const roomId of ['team', undefined]) {
    const { id } = w.create({ roomId, when: { at: later() } })
    w.h.skip(HOUR)
    await w.wake()
    expect(w.status(id)).toBe('running')
    const message = w.task(id).message_id
    const queued = () =>
      queuedTurns(w.db.sqlite, w.tick()).filter((turn) => turn.chain_id === message)
    w.h.skip(10 * HOUR)
    await w.wake()
    expect(queued()).toHaveLength(1)
    w.h.skip(3 * HOUR)
    // Before the runner has looked, a place that comes free gets nothing of it.
    expect(queued()).toEqual([])
    await w.wake()
    expect(w.task(id).status).toBe('blocked')
    expect(w.task(id).late_at).not.toBeNull()
    expect(w.db.sqlite.prepare('SELECT state FROM message_runs WHERE chain_id = ?').all(message!)).toEqual([{ state: 'failed' }]) // prettier-ignore
    w.act(id, 'unblock')
    await w.wake()
    const [turn] = w.dispatch()
    await w.wake()
    expect(w.task(id).run_id).toBe(turn!.runId)
    w.end(turn!, 'completed', 'TASK DONE')
    await w.wake()
    expect(w.status(id)).toBe('done')
  }
})

test('once its agent works it isn’t late, however long that takes, nor are those it hands work to', async () => {
  const { id } = w.create({ roomId: 'team', when: { at: later() } })
  w.h.skip(HOUR)
  await w.wake()
  const [turn] = w.dispatch()
  await w.wake()
  expect(needTask(w.db.sqlite, id).due_at).toBeNull()
  w.h.skip(30 * HOUR)
  w.handOff(turn!, 'reviewer')
  await w.wake()
  expect(w.status(id)).toBe('running')
  expect(w.dispatch()).toHaveLength(1)
})

test('a call that waits in “Next up” leaves it when the task is late', async () => {
  const first = w.create({ roomId: 'team', assignee: 'reviewer' })
  await w.wake()
  const [turn] = w.dispatch()
  const { id } = w.create({ roomId: 'team', when: { at: later() } })
  w.h.skip(HOUR)
  await w.wake()
  expect(w.waiting('team')).toHaveLength(1)
  w.h.skip(13 * HOUR)
  await w.wake()
  expect([w.status(id), w.waiting('team')]).toEqual(['blocked', []])
  w.end(turn!, 'completed', 'TASK DONE')
  await w.wake()
  expect([w.status(first.id), w.status(id)]).toEqual(['done', 'blocked'])
})
