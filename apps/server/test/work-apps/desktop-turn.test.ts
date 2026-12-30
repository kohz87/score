import { afterEach, expect, test } from 'vitest'
import { findingsOf } from '../../src/domain/goals/work/findings.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { LOOK_FIRST, PERSON_USED } from '../../src/desks/desktop/actions.ts'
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
