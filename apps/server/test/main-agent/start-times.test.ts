import { afterEach, beforeEach, expect, test } from 'vitest'
import { dueToday } from '../../src/domain/looking/facts.ts'
import { setRule } from '../../src/domain/main-agent/rules.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import { engineTakesWork } from '../engines/own-work-helpers.ts'
import { homeWorld, type HomeWorld } from './helpers.ts'

// Decision 229: an agent may say when work starts, and a time gives it no right that it hasn't today.

let w: HomeWorld
beforeEach(() => void (w = homeWorld()))
afterEach(() => w.close())
const HOUR = 3_600_000
const later = (ms = HOUR) => new Date(Date.parse(w.tick()) + ms).toISOString()
function turn() {
  w.talk('lead', 'Do it')
  w.dispatch()
  return w.leads()!
}
type Made = { id: string; startsByItself: boolean; startsWhen: string | null; next: string }

test('given out with a time it waits for it, starts once, and the person sees who set it', async () => {
  const run = turn()
  const startAt = later().replace('Z', '+00:00')
  const made = (await w.give(run, { title: 'Look', agentId: 'builder', startAt })) as Made
  expect(made).toMatchObject({ startsByItself: true })
  expect(made.startsWhen).toMatch(/^not before Sat 24 Oct, 10:00/)
  expect(made.next).toContain(`It starts by itself, ${made.startsWhen}.`)
  const next = (await w.give(run, { title: 'Then', agentId: 'reviewer', dependsOn: [made.id], startRule: 'ended' })) as Made // prettier-ignore
  expect(next.startsWhen).toBe('after T-1')
  expect(w.task(next.id)).toMatchObject({ start_by: 'lead', start_rule: 'ended', wanted: true })
  await w.wake()
  expect([w.status(made.id), w.status(next.id)]).toEqual(['todo', 'todo'])
  w.h.skip(HOUR)
  await w.wake()
  expect(w.task(made.id)).toMatchObject({ status: 'running', began: 'schedule', start_by: 'lead' })
})

test('when the person wants to be asked, a time asks nobody less', async () => {
  w.db.tx(
    (sqlite) =>
      void setRule(
        sqlite,
        { agentId: 'lead', kind: 'give', rule: 'ask', verified: true },
        w.tick(),
      ),
  )
  const run = turn()
  const made = (await w.give(run, { title: 'Look', agentId: 'builder', startAt: later() })) as Made
  expect(made).toMatchObject({ startsByItself: false })
  expect(made.next).toMatch(/^It has NOT started: the person wants .* It then starts not before/)
  w.h.skip(2 * HOUR)
  await w.wake()
  expect(w.task(made.id)).toMatchObject({ status: 'todo', wanted: false, start_at: null })
})

test('it waits only for what the agent may know, and for no time that has passed', async () => {
  const run = turn()
  const secret = w.create({ title: 'Of the person', assignee: 'designer', wanted: false })
  const give = (more: object) => w.give(run, { title: 'x', agentId: 'builder', ...more })
  expect(await give({ dependsOn: [secret.id] })).toBe('bad_request')
  expect(await give({ startAt: '2026-10-24T08:00:00Z' })).toBe('bad_request')
  expect(w.tasks()).toHaveLength(1)
  const own = (await w.make(run, { title: 'Mine', assignee: 'lead', startAt: later() })) as Made
  // The person began this work, so it starts by itself, at its time (decision 230).
  expect(own).toMatchObject({ startsByItself: true })
  expect(w.task(own.id)).toMatchObject({ wanted: true, status: 'todo' })
})

test('an agent that may not work unwatched is given no time by another, and none after a task that has one', async () => {
  const undo = engineTakesWork('claude-code', true)
  try {
    storeAgent(w.db, 'coder', 'claude-code')
    w.db.sqlite
      .prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)')
      .run('coder', JSON.stringify({ runtime: 'claude-code' }))
    const run = turn()
    const timed = (await w.give(run, { title: 'Look', agentId: 'builder', startAt: later() })) as Made // prettier-ignore
    const ways = [{ startAt: later() }, { dependsOn: [timed.id] }]
    for (const when of ways) {
      expect(await w.give(run, { title: 'x', agentId: 'coder', ...when })).toBe('not_on_schedules')
      expect(await w.make(run, { title: 'x', assignee: 'coder', ...when })).toBe('not_on_schedules')
    }
    expect(w.tasks()).toHaveLength(1)
    w.db.sqlite.prepare("UPDATE coding_agents SET may_schedule = 1 WHERE id = 'coder'").run()
    for (const when of ways)
      expect(await w.give(run, { title: 'x', agentId: 'coder', ...when })).toMatchObject({
        startsByItself: true,
      })
  } finally {
    undo()
  }
})

test('“Due today” holds the tasks that start today, and leads to each', () => {
  const now = '2026-10-24T09:30:00.000Z'
  const made = (at: string, wanted = true) => w.create({ title: at, wanted, when: { at } }).id
  const id = made('2026-10-24T21:30:00.000Z')
  made('2026-10-24T22:30:00.000Z') // tomorrow in Berlin
  made('2026-10-24T20:00:00.000Z', false) // nobody has started it
  const stuck = made('2026-10-24T19:00:00.000Z')
  w.act(stuck, 'block', 'Something is missing.') // it starts only when the person says so
  expect(dueToday(w.db.sqlite, now, 'Europe/Berlin')).toEqual([
    { time: '23:30', text: '2026-10-24T21:30:00.000Z', minutes: null, meeting: false, link: `/b/tasks/${id}` }, // prettier-ignore
  ])
})
