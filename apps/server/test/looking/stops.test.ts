import { expect, test } from 'vitest'
import { lookingOfMain, removeLooking } from '../../src/domain/looking/settings.ts'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import { setTeamPaused } from '../../src/domain/team-pause.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { addAgent, start } from '../score/join-helpers.ts'
import { step } from '../score/tools-loop-helpers.ts'
import { about, allRows, BRIEF, lookingWorld, script, suggest, type LookingWorld } from './world.ts'

// U5-1as: whatever stops looking around stops it at each place where it could go on. One guard behind another: each is asked
// with the one before it out of the way.

engineSuite()
withMemory()

const MINUTE = 60_000
/** Without the commit that would tell the runner, as when it comes a moment too late. */
const quietly = (w: LookingWorld, sql: string) => void w.sqlite.prepare(sql).run()
const at8 = { at: '2026-12-23T08:00:00.000Z' }

test('U5-1as: a look that ends after it was switched off stores nothing', async () => {
  for (const off of [
    (w: LookingWorld) => quietly(w, 'UPDATE home_looking SET look_on = 0, next_look_at = NULL'),
    (w: LookingWorld) => setTeamPaused(w.sqlite, w.now()),
    (w: LookingWorld) => chooseMain(w.sqlite, 'builder', w.now()),
  ]) {
    const w = await lookingWorld()
    const id = w.task('One')
    w.set({ look: {} })
    w.model.scripts = script([], () => suggest(about(id)))
    // Right in front of the write that ends it: any earlier and the turn itself is stopped.
    const { submit } = w.ingest
    w.ingest.submit = (observation) => {
      if (/^score:sr_.*:end$/.test(String(observation.identity))) off(w)
      return submit.call(w.ingest, observation)
    }
    await w.look()
    expect(allRows(w, 'SELECT 1 FROM home_looks')).toHaveLength(1)
    expect(allRows(w, 'SELECT outcome FROM model_calls')).toEqual([{ outcome: 'ok' }])
    expect(allRows(w, 'SELECT 1 FROM home_suggestions')).toEqual([])
    expect(w.errors).toEqual([])
  }
})

test('U5-1as: a brief that was switched off or paused while the calendar was read isn’t made', async () => {
  for (const [stop, made] of [
    [() => undefined, 1],
    [(w: LookingWorld) => quietly(w, 'UPDATE home_looking SET brief_on = 0, brief_since = NULL'), 0],
    [(w: LookingWorld) => setTeamPaused(w.sqlite, w.now()), 0],
    [(w: LookingWorld) => chooseMain(w.sqlite, 'builder', w.now()), 0],
  ] as const) {
    const w = await lookingWorld(undefined, at8)
    await w.google()
    w.set({ brief: {} })
    w.services.before = ({ body }) => void (body.includes('list_events') && stop(w))
    // At once: the time it is due isn't asked again there.
    await w.server.looking.now('brief')
    expect(allRows(w, 'SELECT 1 FROM home_briefs')).toHaveLength(made)
    expect(w.errors).toEqual([])
  } // prettier-ignore
})

test('U5-1as: while Score holds all work nothing begins, and afterwards it does', async () => {
  const w = await lookingWorld(undefined, at8)
  w.task('One')
  w.set({ look: { from: '08:00' }, brief: {} })
  w.model.scripts = () => step(suggest())
  w.time = Date.parse('2026-12-23T09:00:10.000Z')
  w.held.hold = 'A copy is being made.'
  await w.tick()
  expect(allRows(w, 'SELECT 1 FROM home_looks')).toEqual([])
  expect(allRows(w, 'SELECT 1 FROM home_briefs')).toEqual([])
  w.held.hold = null
  await w.tick()
  expect(allRows(w, "SELECT 1 FROM home_looks WHERE kind = 'look'")).toHaveLength(1)
  expect(allRows(w, 'SELECT 1 FROM home_briefs')).toHaveLength(1)
})

test('U5-1as: a calendar that never answers holds up no brief', async () => {
  const w = await lookingWorld(undefined, at8)
  await w.google()
  w.set({ brief: {} })
  const { connect } = w.services.net
  let asked = 0
  w.services.net.connect = async (...args) => {
    const socket = await connect!(...args)
    const push = socket.push.bind(socket)
    // Its answer to the question is swallowed; the line stays open.
    socket.push = (chunk) => {
      if (!w.services.sent.at(-1)?.body.includes('list_events')) return push(chunk)
      asked += 1
      return true
    }
    return socket
  }
  const from = performance.now()
  await w.tick()
  expect(asked).toBeGreaterThan(0)
  expect(performance.now() - from).toBeLessThan(5000)
  expect(allRows(w, 'SELECT facts FROM home_briefs')).toEqual([{ facts: expect.stringContaining('Couldn’t read Google Calendar') as string }]) // prettier-ignore
  expect(allRows(w, 'SELECT outcome FROM home_looks')).toEqual([{ outcome: 'stopped' }])
}, 30_000)

test('U5-1as: with five open suggestions it doesn’t look, and with four it does', async () => {
  const w = await lookingWorld(undefined, at8)
  const ids = Array.from({ length: 5 }, (_, n) => w.task(`Task ${n}`))
  w.set({ look: { usdPerDay: 100 } })
  w.model.scripts = script([], () => suggest(...ids.map((id) => about(id))))
  await w.look()
  expect(w.open()).toHaveLength(5)
  const looks = () => allRows(w, 'SELECT 1 FROM home_looks').length
  w.time = Date.parse('2026-12-23T09:00:10.000Z')
  await w.tick()
  expect(looks()).toBe(1)
  quietly(w, "UPDATE home_suggestions SET state = 'done', ended_at = '2026-12-23' WHERE rowid = 1")
  w.time += 60 * MINUTE
  await w.tick()
  expect(looks()).toBe(2)
})

test('U5-1as: removing the agent ends its look first, and takes its suggestions and briefs along', async () => {
  const joined = await start()
  await addAgent(joined)
  await joined.api('PUT', '/api/home/main', { agentId: 'helper' })
  const { app, db } = joined.server
  const order: string[] = []
  const { release } = app.looking!
  app.looking!.release = async (agentId) => {
    await release(agentId)
    order.push(`released ${agentId}, removed ${String(db.sqlite.prepare("SELECT removed_at IS NOT NULL AS over FROM agent_profiles WHERE id = 'helper'").get()?.['over'])}`) // prettier-ignore
  }
  await joined.api('DELETE', '/api/score-agents/helper')
  expect(order).toEqual(['released helper, removed 0'])

  const w = await lookingWorld(undefined, at8)
  const id = w.task('One')
  w.set({ look: {}, brief: BRIEF })
  w.model.scripts = script([], () => suggest(about(id)))
  await w.look()
  await w.server.looking.now('brief')
  for (const table of ['home_looking', 'home_suggestions', 'home_briefs'])
    expect(allRows(w, `SELECT 1 FROM ${table}`), table).toHaveLength(1)
  w.db.tx((tx) => removeLooking(tx, 'builder'))
  expect(w.open()).toHaveLength(1)
  w.db.tx((tx) => removeLooking(tx, 'lead'))
  for (const table of ['home_looking', 'home_suggestions', 'home_briefs'])
    expect(allRows(w, `SELECT 1 FROM ${table}`), table).toEqual([])
  expect(lookingOfMain(w.sqlite)!.look.on).toBe(false)
})
