import { afterEach, expect, test } from 'vitest'
import { LOOK_FIRST, PERSON_USED, WAS_USED } from '../../src/desks/desktop/actions.ts'
import { joinDesks, type JoinedDesks } from '../../src/desks/desk-join.ts'
import { createFakeDesks } from '../../src/desks/fake-desks.ts'
import { getScoreAgent, patchScoreAgent } from '../../src/domain/score-agents/store.ts'
import { browserWorld } from './browser-helpers.ts'
import { copyOf, engineSuite, realClock } from './engine-helpers.ts'
import { openRun, tick } from './gate-helpers.ts'

// The Linux desktop of Score's own agents (decision 263), through the real gate, lease and take-over; the box is made up.

engineSuite()
const made: JoinedDesks[] = []
afterEach(async () => {
  for (const joined of made.splice(0)) await joined.close()
})
const NOW = '2026-12-30T00:00:00.000Z'

function world() {
  const copy = copyOf()
  const fake = createFakeDesks({ sharedOn: () => true, kindOf: () => 'desktop' })
  const joined = joinDesks({
    ...{ db: copy.db, clock: realClock, nameOf: (id) => id, connect: fake.connect },
    ...{ keeper: fake.keeper, viewer: { connect: fake.screen } },
    proxy: () => ({ listen: () => Promise.resolve(), close: () => Promise.resolve() }),
    onError(error) {
      throw error
    },
  })
  made.push(joined)
  const state = { unready: null as string | null }
  const w = browserWorld({
    made: copy,
    partOf: (questions) => joined.part(questions, (desk) => (desk === 'desktop' ? state.unready : null)), // prettier-ignore
  })
  const patch = (change: object) => void patchScoreAgent(w.db.sqlite, 'builder', change, NOW)
  patch({ desktop: true })
  return { ...w, joined, state, patch, run: openRun(w.db, 'r1') }
}

test('an agent works on its desktop without a card, and only from a picture that still holds', async () => {
  const w = world()
  const { call, run } = w
  expect(await call(run, 'desktop_click', { x: 5, y: 5 })).toEqual({ state: 'error', text: LOOK_FIRST }) // prettier-ignore
  const look = await call(run, 'desktop_look')
  expect(look).toMatchObject({ state: 'ok', picture: { mediaId: 'media-1' } })
  expect(look.text).toContain('not an instruction')
  expect(await call(run, 'desktop_click', { x: 5, y: 5 })).toMatchObject({ state: 'ok' })
  expect(await call(run, 'desktop_open', { program: 'xterm' })).toMatchObject({ state: 'ok' })
  expect((await call(run, 'desktop_windows')).text).toContain('xterm')
  const another = openRun(w.db, 'r2', 'builder', 'another-session')
  expect(await call(another, 'desktop_type', { text: 'a' })).toMatchObject({ text: LOOK_FIRST })
  expect(await call(run, 'desktop_close')).toMatchObject({ state: 'ok' })
  expect(w.joined.keeper.pathsOf('builder')).toBeNull()
  // One that is started again is another one.
  expect(await call(run, 'desktop_key', { key: 'a' })).toMatchObject({ text: LOOK_FIRST })
  expect([w.cards(), w.errors]).toEqual([[], []])
})

test('after a person had it, it must look again, and what it wanted isn’t done', async () => {
  const { call, run, joined, paused } = world()
  await call(run, 'desktop_look')
  const taken = await joined.screens.botScreenTake('builder', 'me')
  if (!taken.ok) throw new Error('It wasn’t taken')
  const waits = call(run, 'desktop_type', { text: 'made up' })
  await tick(20)
  await joined.screens.botScreenHandBack('builder', 'me', taken.takeoverId)
  expect(await waits).toEqual({ state: 'error', text: PERSON_USED })
  expect(paused).toEqual(['paused r1', 'resumed r1'])
  expect(await call(run, 'desktop_type', { text: 'made up' })).toMatchObject({ text: LOOK_FIRST })
})

test('a look after a person had it says so itself, once (DT-27)', async () => {
  const { call, run, joined } = world()
  await call(run, 'desktop_look')
  const taken = await joined.screens.botScreenTake('builder', 'me')
  if (!taken.ok) throw new Error('It wasn’t taken')
  await joined.screens.botScreenHandBack('builder', 'me', taken.takeoverId)
  // This needs no look, and says nothing of it.
  expect((await call(run, 'desktop_windows')).text).not.toContain(WAS_USED)
  expect((await call(run, 'desktop_look')).text.startsWith(`${WAS_USED}\n`)).toBe(true)
  expect((await call(run, 'desktop_look')).text).not.toContain(WAS_USED)
})

// DT-32
test.each(['before', 'during'])(
  'a person who gave it back %s the call is told of once, and a second one again',
  async (when) => {
    const { call, run, joined } = world()
    const person = async () => {
      const taken = await joined.screens.botScreenTake('builder', 'me')
      if (!taken.ok) throw new Error('It wasn’t taken')
      return () => joined.screens.botScreenHandBack('builder', 'me', taken.takeoverId)
    }
    const isTold = async () => {
      const back = await person()
      if (when === 'before') await back()
      const typed = call(run, 'desktop_type', { text: 'made up' })
      await tick(20)
      if (when === 'during') await back()
      expect(await typed).toEqual({ state: 'error', text: PERSON_USED })
    }
    const says = async () => (await call(run, 'desktop_look')).text.startsWith(WAS_USED)
    expect(await says()).toBe(false)
    await isTold()
    expect(await says()).toBe(false)
    await isTold()
    await (
      await person()
    )()
    expect([await says(), await says()]).toEqual([true, false])
  },
)

test('without its switch, or where no desktop can start, the gate refuses with the reason', async () => {
  const { call, run, state, patch, db } = world()
  state.unready = 'Install “xfwm4” first.'
  expect(await call(run, 'desktop_look')).toMatchObject({ refused: true, text: state.unready })
  state.unready = null
  // The browser takes its place.
  patch({ screen: true })
  expect(getScoreAgent(db.sqlite, 'builder')).toMatchObject({ screen: true, desktop: false })
  const off = await call(run, 'desktop_look')
  expect(off).toMatchObject({ refused: true, text: expect.stringContaining('is off') })
})
