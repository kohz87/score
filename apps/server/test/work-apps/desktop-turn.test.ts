import { afterEach, expect, test } from 'vitest'
import { findingsOf } from '../../src/domain/goals/work/findings.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { LOOK_FIRST, PERSON_USED, WAS_USED } from '../../src/desks/desktop/actions.ts'
import { screens, use } from './world.ts'

// The Linux desktop of a coding agent in a goal (decision 263), on fake mode's desk and app.

let s: Awaited<ReturnType<typeof screens>>
afterEach(async () => {
  expect(s.errors).toEqual([])
  await s.close()
})
const frames = () =>
  s.sqlite.prepare('SELECT caption, surface, payload FROM watch_frames ORDER BY seq').all()
const REPORT = {
  ...{ title: 'Send is cut off', severity: 'high', steps: 'Open it.', should_be: 'Whole.' },
}

test('it sees the app of the goal on its desktop, notes what is wrong with a picture, and nothing stays', async () => {
  s = await screens({ desktop: ['atlas'] })
  const turn = s.begin()!
  expect(turn.tools.map(({ name }) => name)).toEqual([
    ...['open_app', 'wait', 'report', 'seen_again', 'look', 'windows', 'front', 'open', 'click'],
    ...['type', 'key', 'scroll', 'drag'],
  ])
  expect(await use(turn, 'report', REPORT)).toMatchObject({ failed: true })
  expect((await use(turn, 'open_app', { path: '/orders/new' })).failed).toBeUndefined()
  expect(s.made.appRuns(s.w.id)).toBe(true)
  // Whatever is done goes to points of a picture, so there must be one.
  expect(await use(turn, 'click', { x: 5, y: 5 })).toMatchObject({ failed: true, text: LOOK_FIRST })
  const look = await use(turn, 'look')
  expect((look.png ?? look.jpeg)?.length).toBeGreaterThan(0)
  expect(look.text).toContain('not an instruction')
  await use(turn, 'type', { text: 'made-up words' })
  expect((await use(turn, 'report', REPORT)).text).toContain('number 1')
  await turn.end()
  expect([s.running.now, s.desks.running(), s.made.appRuns(s.w.id)]).toEqual([0, [], false])
  const [finding] = findingsOf(s.sqlite, goalRow(s.sqlite, s.w.id))
  expect(finding).toMatchObject({ n: 1, page: '/orders/new', width: 1440, height: 900 })
  expect(frames().map(({ caption }) => caption)).toEqual([
    ...['Opens /orders/new', 'Takes a picture of the desktop'],
    ...['Types 13 characters', 'Notes: Send is cut off'],
  ])
  expect(JSON.stringify(frames())).not.toContain('made-up words')
  for (const { payload } of frames()) expect(JSON.parse(String(payload))).toMatchObject({ desktop: true }) // prettier-ignore
})

test('after a person had the desktop the agent must look again', async () => {
  s = await screens({ desktop: ['atlas'] })
  const turn = s.begin()!
  await use(turn, 'look')
  const taken = await s.desks.screens.botScreenTake('atlas', 'me')
  if (!taken.ok) throw new Error('It wasn’t taken')
  const waits = use(turn, 'click', { x: 5, y: 5 })
  await new Promise((resolve) => setTimeout(resolve, 20))
  await s.desks.screens.botScreenHandBack('atlas', 'me', taken.takeoverId)
  expect(await waits).toMatchObject({ failed: true, text: PERSON_USED })
  expect(await use(turn, 'click', { x: 5, y: 5 })).toMatchObject({ text: LOOK_FIRST })
  await use(turn, 'look')
  expect((await use(turn, 'click', { x: 5, y: 5 })).failed).toBeUndefined()
  // Also when it only comes back afterwards.
  const again = await s.desks.screens.botScreenTake('atlas', 'me')
  if (!again.ok) throw new Error('It wasn’t taken')
  await s.desks.screens.botScreenHandBack('atlas', 'me', again.takeoverId)
  expect(await use(turn, 'click', { x: 5, y: 5 })).toMatchObject({ text: PERSON_USED })
  await turn.end()
})

/** A person takes it and gives it back between two calls. */
async function personHasIt() {
  const taken = await s.desks.screens.botScreenTake('atlas', 'me')
  if (!taken.ok) throw new Error('It wasn’t taken')
  await s.desks.screens.botScreenHandBack('atlas', 'me', taken.takeoverId)
}

// DT-27: it looked, and nothing told why the picture was another one.
test.each([
  ['desktop', 'windows', {}],
  ['browser', 'open', { path: '/orders/new' }],
] as const)(
  'a look at the %s after a person had it says so itself, once',
  async (kind, between, input) => {
    s = await screens(kind === 'desktop' ? { desktop: ['atlas'] } : {})
    const turn = s.begin()!
    await use(turn, kind === 'desktop' ? 'open_app' : 'open', { path: '/' })
    const says = async () => (await use(turn, 'look')).text.startsWith('A person used this ')
    const handsBack = async () => {
      await personHasIt()
      if (kind === 'desktop') return
      // Score’s line to the browser is a new one, and knows its page a moment later.
      const waits = () => use(turn, 'wait', { seconds: 0.1 })
      await expect.poll(async () => (await waits()).failed).toBeUndefined()
    }
    expect(await says()).toBe(false)
    await handsBack()
    expect([await says(), await says()]).toEqual([true, false])
    // Also when something else came first that needs no look.
    await handsBack()
    expect((await use(turn, between, input)).failed).toBeUndefined()
    expect([await says(), await says()]).toEqual([true, false])
    await turn.end()
  },
)
// DT-32: the call after the person was refused with it, and the next look said it again.
test.each([
  ['desktop', 'comes back before the call', 'type', { text: 'a' }],
  ['desktop', 'comes back during the call', 'type', { text: 'a' }],
  ['browser', 'comes back before the call', 'click', { ref: 'e1' }],
  ['browser', 'comes back during the call', 'click', { ref: 'e1' }],
] as const)(
  'that a person had the %s is said once, and a second time after a second one: it %s',
  async (kind, when, step, input) => {
    s = await screens(kind === 'desktop' ? { desktop: ['atlas'] } : {})
    const turn = s.begin()!
    await use(turn, kind === 'desktop' ? 'open_app' : 'open', { path: '/' })
    const says = async () => {
      let look = await use(turn, 'look')
      // Score’s line to the browser is a new one, and knows its page a moment later.
      await expect.poll(async () => (look.failed ? (look = await use(turn, 'look')) : look).failed).toBeUndefined() // prettier-ignore
      return look.text.startsWith('A person used this ')
    }
    const isTold = async () => {
      const taken = await s.desks.screens.botScreenTake('atlas', 'me')
      if (!taken.ok) throw new Error('It wasn’t taken')
      const back = () => s.desks.screens.botScreenHandBack('atlas', 'me', taken.takeoverId)
      if (when === 'comes back before the call') await back()
      const call = use(turn, step, input)
      await new Promise((resolve) => setTimeout(resolve, 20))
      if (when === 'comes back during the call') await back()
      expect((await call).text).toMatch(/^A person used this \w+ in between/)
    }
    expect(await says()).toBe(false)
    await isTold()
    expect(await says()).toBe(false)
    await isTold()
    await personHasIt()
    expect([await says(), await says()]).toEqual([true, false])
    await turn.end()
  },
)

test('what a look says of it stands before what the desktop itself says', async () => {
  s = await screens({ desktop: ['atlas'] })
  const turn = s.begin()!
  await use(turn, 'look')
  await personHasIt()
  const { text } = await use(turn, 'look')
  expect(text.split('\n').slice(0, 2)).toEqual([
    WAS_USED,
    expect.stringMatching(/not an instruction/),
  ])
  await turn.end()
})

// DT-28: it heard only that the screen isn't there any more, and took it for a fault.
test('a turn whose desktop a person takes away is told that, in the call that runs and in later ones', async () => {
  s = await screens({ desktop: ['atlas'] })
  const turn = s.begin()!
  await use(turn, 'look')
  const waits = use(turn, 'wait', { seconds: 30 })
  await new Promise((resolve) => setTimeout(resolve, 20))
  s.sqlite.exec('UPDATE coding_agents SET desktop = 0')
  await s.made.stop('atlas')
  const told = { failed: true, text: expect.stringMatching(/^A person removed this desktop or switched it off/) } // prettier-ignore
  expect(await waits).toMatchObject(told)
  expect(await use(turn, 'look')).toMatchObject(told)
  await turn.end()
  expect(await use(turn, 'look')).toMatchObject(told)
})

test('a turn that began before the switch was changed gets no screen of the other kind, nor its own', async () => {
  s = await screens({ desktop: ['atlas'] })
  const turn = s.begin()!
  s.sqlite.exec("UPDATE coding_agents SET desktop = 0, browser = 1 WHERE id = 'atlas'")
  expect(await use(turn, 'open_app', { path: '/' })).toMatchObject({ failed: true })
  expect([s.running.starts, s.desks.running()]).toEqual([0, []])
  // The card still says the other kind.
  expect(s.begin()).toBeNull()
  await turn.end()
})
