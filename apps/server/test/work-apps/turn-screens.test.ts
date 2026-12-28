import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { appStuck, appWorks, noteAppFailure } from '../../src/domain/goals/work/app-failures.ts'
import { findingsOf } from '../../src/domain/goals/work/findings.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { ask, said, seen } from '../goals/work-helpers.ts'
import { refOf, screens, use } from './world.ts'

// The screen of a coding agent in a goal (decisions 249 to 251), on fake mode's desk and app.

let s: Awaited<ReturnType<typeof screens>>
afterEach(async () => {
  expect(s.errors).toEqual([])
  await s.close()
})

test('it opens the app, sees it small, notes what is wrong with a picture, and nothing stays afterwards', async () => {
  s = await screens()
  const turn = s.begin()!
  await use(turn, 'open', { path: '/orders/new' })
  expect(s.made.appRuns(s.w.id)).toBe(true)
  expect(s.desks.running()).toEqual(['atlas'])
  await use(turn, 'size', { width: 390, height: 844 })
  const look = await use(turn, 'look', { picture: true })
  expect(look.text).toContain('Send')
  expect(look.png?.length).toBeGreaterThan(0)
  await use(turn, 'type', { ref: refOf(look, 'Amount'), text: '12' })
  expect((await use(turn, 'errors')).text).toContain('total is not a function')
  const noted = await use(turn, 'report', {
    ...{ title: 'Send is cut off', severity: 'high', steps: 'Open it at 390.' },
    should_be: 'Whole.',
  })
  expect(noted.text).toContain('number 1')
  await turn.end()
  expect([s.running.now, s.desks.running(), s.made.appRuns(s.w.id)]).toEqual([0, [], false])
  expect((await use(turn, 'look')).failed).toBe(true)
  const [finding] = findingsOf(s.sqlite, goalRow(s.sqlite, s.w.id))
  expect(finding).toMatchObject({
    n: 1,
    page: '/orders/new',
    width: 390,
    state: 'open',
    seen: null,
  })
  const captions = s.sqlite.prepare('SELECT caption FROM watch_frames ORDER BY seq').all()
  expect(captions.map(({ caption }) => caption)).toEqual([
    ...['Opens /orders/new', 'Shows it 390 px wide', 'Takes a picture of the page'],
    ...['Writes into field “Amount”', 'Notes: Send is cut off'],
  ])
})

test('a turn takes 60 pictures and no more; looking without one goes on', async () => {
  s = await screens()
  const turn = s.begin()!
  await use(turn, 'open', { path: '/' })
  for (let n = 0; n < 60; n += 1)
    expect((await use(turn, 'look', { picture: true })).png?.length).toBeGreaterThan(0)
  const more = await use(turn, 'look', { picture: true })
  expect(more.png).toBeUndefined()
  expect(more.text).toContain('has taken its 60 pictures')
  expect(more.text).toContain('Two orders wait.')
  await turn.end()
})

test('“fixed” takes a second look with a picture, and the pictures go with the goal', async () => {
  s = await screens()
  const turn = s.begin()!
  await use(turn, 'open', { path: '/' })
  await use(turn, 'report', {
    title: 'Small',
    severity: 'low',
    steps: 'Open.',
    should_be: 'Large.',
  })
  expect((await use(turn, 'seen_again', { finding: 2, fixed: true })).failed).toBe(true)
  await turn.end()
  const one = () => findingsOf(s.sqlite, goalRow(s.sqlite, s.w.id))[0]!
  // Whoever changes files says nothing about what was seen.
  await s.w.end({ reply: said('Repaired it.'), changes: true })
  expect(one().state).toBe('changed')
  const again = s.begin()!
  await use(again, 'open', { path: '/' })
  await use(again, 'seen_again', { finding: 1, fixed: false })
  expect(one().state).toBe('open')
  await use(again, 'seen_again', { finding: 1, fixed: true })
  expect(one()).toMatchObject({ state: 'fixed', seen: { by: expect.any(String) as string } })
  await again.end()
  // Frames hold some of them too: they go with their own time.
  s.sqlite.exec('DELETE FROM watch_frames')
  const held = () => Number(s.sqlite.prepare('SELECT count(*) AS n FROM goal_findings f JOIN media m ON m.id IN (f.media_id, f.seen_media_id)').get()!['n']) // prettier-ignore
  expect(held()).toBeGreaterThan(0)
  const before = s.refsOf()
  s.sqlite.prepare('DELETE FROM goal_findings').run()
  const sum = (rows: ReturnType<typeof s.refsOf>) => rows.reduce((all, row) => all + Number(row['refs']), 0) // prettier-ignore
  expect(sum(before) - sum(s.refsOf())).toBe(2)
})

test('what is still wrong is told to who repairs it, and who may look hears how', async () => {
  s = await screens()
  s.wants(['birch'])
  await s.w.end({ reply: ask('birch', 'Look at the pages.') })
  expect(s.w.now()?.agent).toBe('birch')
  expect(s.w.now()!.input).toContain('About the app of this goal:')
  const turn = s.begin('birch')!
  await use(turn, 'open', { path: '/' })
  await use(turn, 'report', { title: 'Too pale.', severity: 'medium', steps: 'Open it.', should_be: 'Dark.' }) // prettier-ignore
  await turn.end()
  await s.w.end({ reply: said('One thing is wrong.') })
  expect(s.w.now()?.agent).toBe('atlas')
  expect(s.w.now()!.input).toContain('> 1. (medium) Too pale. At /')
  expect(s.w.now()!.input).not.toContain('score_screen')
  expect(seen(s.w).work).toMatchObject({ app: 'stopped', findings: [{ n: 1 }] })
})

test('no turn has a screen without its switch, its place on the card and its own step', async () => {
  s = await screens({ browser: ['birch'] })
  expect(s.begin('atlas')).toBeNull()
  // The step is that of Atlas.
  s.wants(['atlas', 'birch'])
  expect(s.begin('birch')).toBeNull()
  s.sqlite.exec("UPDATE coding_agents SET browser = 1 WHERE id = 'atlas'")
  expect(s.begin('atlas', 'another-turn')).toBeNull()
  expect(s.begin('atlas')).not.toBeNull()
  s.wants(['birch'])
  expect(s.begin('atlas')).toBeNull()
})

test('an app that nobody told Score about isn’t started, and the agent hears what to say', async () => {
  s = await screens()
  s.sqlite.exec('DELETE FROM work_apps')
  const turn = s.begin()!
  const answer = await use(turn, 'open', { path: '/' })
  expect(answer).toMatchObject({ failed: true })
  expect(answer.text).toContain('Score doesn’t know yet how to start this app')
  expect(s.running.starts).toBe(0)
  await turn.end()
})

test('LW-screen brake: the app doesn’t start twice in a row, and the goal waits for the person', async () => {
  s = await screens({ command: 'broken start' })
  const turn = s.begin()!
  expect((await use(turn, 'open', { path: '/' })).text).toContain('didn’t start')
  await s.w.look()
  expect(goalRow(s.sqlite, s.w.id).state).toBe('running')
  await use(turn, 'open', { path: '/' })
  await s.w.look()
  const goal = goalRow(s.sqlite, s.w.id)
  expect(goal).toMatchObject({ state: 'paused', pause_reason: 'brake' })
  expect(goal.pause_note).toContain('Twice in a row: The app didn’t start.')
  await turn.end()
  // "Go on" begins anew.
  await s.w.goOn()
  expect(goalRow(s.sqlite, s.w.id).state).toBe('running')
  const more = s.begin()!
  await use(more, 'open', { path: '/' })
  await s.w.look()
  expect(goalRow(s.sqlite, s.w.id).state).toBe('running')
  await more.end()
})

test('LW-s6: the goal waits exactly when the last two starts in a row failed', async () => {
  s = await screens()
  const { id } = s.w
  fc.assert(
    fc.property(fc.array(fc.boolean(), { maxLength: 12 }), (starts) => {
      appWorks(s.sqlite, id)
      const [last, before] = starts.toReversed()
      // Each stop is followed by "Go on" in life; here the count goes on, so more than two in a row stay stuck.
      for (const works of starts) {
        if (works) appWorks(s.sqlite, id)
        else noteAppFailure(s.sqlite, id, 'It ended.')
      }
      expect(appStuck(s.sqlite, id) !== null).toBe(last === false && before === false)
    }),
  )
})

test('turning the switch off ends its screen at once', async () => {
  s = await screens()
  const turn = s.begin()!
  await use(turn, 'open', { path: '/' })
  await s.made.stop('atlas')
  expect([s.running.now, s.desks.running()]).toEqual([0, []])
  expect((await use(turn, 'open', { path: '/' })).failed).toBe(true)
  expect(s.running.starts).toBe(1)
})
