import { afterEach, expect, test } from 'vitest'
import { seen, world, type World } from './work-helpers.ts'

// Decision 253: before the first round the installed packages come along and the person's commands prepare the copy.

let w: World
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const PACKAGES = 'Installed packages: 1.2 GB, copied once.'
const ran = () => w.commands.map(({ command }) => command)

test('the packages come once, then what prepares the copy runs in its order, and only then somebody works', async () => {
  w = await world({}, true, [], { prepare: ['make client', 'make forms'], said: PACKAGES })
  expect(w.ready.shown).toEqual([{ kind: 'packages', done: 1, total: 2 }])
  expect(ran()).toEqual(['make client', 'make forms'])
  expect(w.now()?.input).toContain(PACKAGES)
  expect(w.now()?.input).toContain('Score never installs packages')
  expect(seen(w).work.copy?.ready).toEqual([PACKAGES])
  expect(seen(w).work.now).toMatchObject({ kind: 'agent' })

  // The same lock file and the same list: nothing runs again.
  await w.end({ changes: true })
  expect(ran()).toHaveLength(2)
  // Another lock file: before the commit of that round, so what it writes is in it.
  w.ready.locks = 'two'
  await w.end({ changes: true })
  expect(ran()).toEqual(['make client', 'make forms', 'make client', 'make forms'])
  // Another list.
  w.ready.prepare = ['make client']
  await w.end({ changes: true })
  expect(ran().slice(4)).toEqual(['make client'])
  expect(w.ready.shown).toHaveLength(1)
})

test('one that fails is told to the person and the agent, ends nothing, and is tried again after the round', async () => {
  w = await world({}, true, [], { prepare: [], said: PACKAGES })
  w.ready.prepare = ['make client', 'make forms']
  w.fails.add('make client')
  await w.end({ changes: true })
  expect(ran()).toEqual(['make client'])
  const failed = '“make client”, which prepares the copy, failed: No.'
  expect(seen(w).view.state).toBe('running')
  expect(seen(w).work.copy?.ready).toEqual([PACKAGES, failed])
  expect(w.now()?.input).toContain(failed)
  w.fails.clear()
  await w.end({ changes: true })
  expect(ran()).toEqual(['make client', 'make client', 'make forms'])
  expect(seen(w).work.copy?.ready).toEqual([PACKAGES])
})

test('Stop ends the copying: nobody works, and “Go on” begins it again', async () => {
  w = await world({}, true, [], { stops: true, prepare: ['make client'], said: PACKAGES })
  expect(seen(w)).toMatchObject({ view: { state: 'paused' }, work: { now: null } })
  expect([w.begun, ran(), seen(w).work.copy?.ready]).toEqual([[], [], []])
  await w.goOn()
  expect(w.ready.shown).toHaveLength(2)
  expect(ran()).toEqual(['make client'])
  expect(w.now()).toMatchObject({ agent: 'atlas' })
})

test('what a dead server was doing isn’t shown after its end', async () => {
  w = await world()
  w.sqlite
    .prepare('UPDATE goal_work SET doing = ? WHERE goal_id = ?')
    .run(JSON.stringify({ kind: 'packages', done: 1, total: 2 }), w.id)
  expect(seen(w).work.now).toEqual({ kind: 'packages', done: 1, total: 2 })
  await w.restart()
  expect(w.sqlite.prepare('SELECT doing FROM goal_work').all()).toEqual([{ doing: null }])
})
