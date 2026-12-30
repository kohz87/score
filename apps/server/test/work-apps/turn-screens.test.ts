import fc from 'fast-check'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { appStuck, appWorks, noteAppFailure } from '../../src/domain/goals/work/app-failures.ts'
import { findingsOf } from '../../src/domain/goals/work/findings.ts'
import { goalRow, newestOrders, writeOrders } from '../../src/domain/goals/store.ts'
import { insertRow } from '../db-helpers.ts'
import { ask, said, seen } from '../goals/work-helpers.ts'
import { keepsDatabase } from '../../src/work-apps/turn-screens.ts'
import { addGoalCommand } from '../../src/runtimes/coding/long-work/goal-list.ts'
import { fakeWorkApps } from '../../src/work-apps/fake-apps.ts'
import { AppWaits, type WorkApps } from '../../src/work-apps/types.ts'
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

test('before the app runs what the person put on the project’s list, as it is at that start', async () => {
  s = await screens()
  const turn = s.begin()!
  const list = (command: string, runs: 'app' | 'new' | 'check' | 'start', now: string) =>
    addGoalCommand(s.sqlite, 'atlas', { command, runs, folder: s.folder }, now)
  list('node seed.mjs', 'new', '2026-12-28T00:00:01.000Z')
  list('npm test', 'check', '2026-12-28T00:00:02.000Z')
  list('node generate.mjs', 'start', '2026-12-28T00:00:03.000Z')
  await use(turn, 'open', { path: '/' })
  expect(s.running.prepare).toEqual([{ command: 'node seed.mjs', onlyNew: true }])
  list('node build.mjs', 'app', '2026-12-28T00:00:04.000Z')
  await use(turn, 'open', { path: '/', new_data: true })
  expect(s.running.prepare.at(-1)).toEqual({ command: 'node build.mjs', onlyNew: false })
  await turn.end()
})

test('LW-s10: the app and what runs before it follow the rule of the lists at each start, with the scripts of the copy', async () => {
  s = await screens({ command: 'npm run dev' })
  const copy = mkdtempSync(join(tmpdir(), 'copy-'))
  const scripts = (all: Record<string, string>) =>
    writeFileSync(join(copy, 'package.json'), JSON.stringify({ scripts: all }))
  s.sqlite.prepare('UPDATE goals SET work_copy = ? WHERE id = ?').run(copy, s.w.id)
  writeFileSync(join(s.folder, 'package.json'), '{"scripts":{"migrate":"prisma migrate deploy"}}')
  addGoalCommand(s.sqlite, 'atlas', { command: 'npm run migrate', runs: 'app', folder: s.folder }, '2026-12-28T00:00:01.000Z') // prettier-ignore
  const turn = s.begin()!
  const opens = async () => (await use(turn, 'open', { path: '/', new_data: true })).text
  scripts({ dev: 'vite' })
  expect(await opens()).toContain('no script “migrate”')
  // What the agent wrote there since.
  scripts({ dev: 'vite', migrate: 'prisma migrate deploy', postmigrate: 'git push' })
  expect(await opens()).toContain('looks like a release or a push')
  scripts({ dev: 'npm publish', migrate: 'prisma migrate deploy' })
  expect(await opens()).toContain('looks like a release or a push')
  expect([s.running.starts, appStuck(s.sqlite, s.w.id)]).toEqual([0, null])
  scripts({ dev: 'vite', migrate: 'prisma migrate deploy' })
  await opens()
  expect(s.running.starts).toBe(1)
  await turn.end()
  rmSync(copy, { recursive: true })
})

// docs/bugs/v2.md: whoever took over brought the app of its own folder.
test('whoever takes over sees the app of the project that the copy was made of', async () => {
  s = await screens()
  const [key, at] = ['0'.repeat(36), '2026-12-28T00:00:00.000Z']
  insertRow(s.sqlite, 'work_copies', {
    ...{ id: key, job_id: 'job', agent_id: 'atlas', root: `/copies/${key}`, source: s.folder },
    ...{ chosen: s.folder, source_ref: 'agent:atlas', main: 'main', state: 'ready' },
    ...{ branch: 'goal', base: 'a', made_at: at, used_at: at },
  })
  s.sqlite.prepare('UPDATE goals SET work_copy = ? WHERE id = ?').run(`/copies/${key}`, s.w.id)
  const { orders } = newestOrders(s.sqlite, s.w.id)
  writeOrders(s.sqlite, s.w.id, { ...orders, starts: 'birch', added: ['atlas'] }, at)
  s.sqlite.prepare("UPDATE coding_agents SET workspace = '/srv/birch' WHERE id = 'birch'").run()
  const turn = s.begin()!
  expect((await use(turn, 'open', { path: '/' })).failed).toBeFalsy()
  expect(s.running.starts).toBe(1)
  await turn.end()
})

test('a new database means a new start of the app; it is kept while the goal has its copy and isn’t over', async () => {
  s = await screens()
  const turn = s.begin()!
  await use(turn, 'open', { path: '/' })
  await use(turn, 'open', { path: '/' })
  await use(turn, 'open', { path: '/', new_data: true })
  expect(s.running).toMatchObject({ now: 1, most: 1, newData: [false, true] })
  await turn.end()
  const kept = () => keepsDatabase(s.sqlite, s.w.id)
  const over = (sql: string) => s.sqlite.prepare(`UPDATE goals SET ${sql} WHERE id = ?`).run(s.w.id)
  const id = '00000000-0000-4000-8000-000000000001'
  over(`work_copy = '/srv/copies/${id}'`)
  // Its copy is gone.
  expect(kept()).toBe(false)
  insertRow(s.sqlite, 'work_copies', { id, root: `/srv/copies/${id}`, source: '/srv/shop', source_ref: 'agent:atlas', state: 'ready', ...{ job_id: 'job', agent_id: 'atlas', chosen: '/srv/shop', main: 'main', made_at: 'now',
    ...{ branch: 'work', base: 'a'.repeat(40) }, used_at: 'now', } }) // prettier-ignore
  expect(kept()).toBe(true)
  over("state = 'ended', ended_at = updated_at, outcome = 'met'")
  expect(kept()).toBe(false)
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
  const right = { finding: 1, fixed: true }
  // The files are still those it was found in.
  const same = s.begin()!
  await use(same, 'open', { path: '/' })
  expect((await use(same, 'seen_again', right)).text).toContain('only after a change that is saved')
  await same.end()
  // Whoever changes files says nothing about what was seen.
  await s.w.end({ reply: said('Repaired it.'), changes: true })
  expect(one().state).toBe('changed')
  const again = s.begin()!
  await use(again, 'open', { path: '/' })
  await use(again, 'seen_again', { finding: 1, fixed: false })
  expect(one().state).toBe('open')
  // Another page or another width shows nothing about it.
  await use(again, 'open', { path: '/orders/new' })
  expect((await use(again, 'seen_again', right)).text).toContain('was seen at /, 1440 px wide')
  await use(again, 'open', { path: '/' })
  await use(again, 'size', { width: 390, height: 844 })
  expect((await use(again, 'seen_again', right)).failed).toBe(true)
  expect(one().state).toBe('open')
  await use(again, 'size', { width: 1440, height: 900 })
  await use(again, 'seen_again', right)
  expect(one()).toMatchObject({ state: 'fixed', seen: { by: expect.any(String) as string } })
  // Not even by a write past Score's own words.
  expect(() => s.sqlite.exec('UPDATE goal_findings SET seen_commit = found_commit')).toThrow(
    'CHECK',
  )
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

test('a step that says the same words as Score hides nothing that was found', async () => {
  s = await screens()
  s.wants(['birch'])
  await s.w.end({ reply: ask('birch', 'Look. About the app of this goal: what is wrong?') })
  const turn = s.begin('birch')!
  await use(turn, 'open', { path: '/' })
  await use(turn, 'report', { title: 'Too pale.', severity: 'medium', steps: 'Open it.', should_be: 'Dark.' }) // prettier-ignore
  await turn.end()
  expect(s.w.now()!.input).toContain('the tools of “score_screen”')
  await s.w.end({ reply: said('About the app of this goal: nothing.') })
  expect(s.w.now()!.input).toContain('> 1. (medium) Too pale. At /')
})

test('when the desk can’t end, the app does, and the next turn gets the screen', async () => {
  s = await screens()
  const real = s.desks.apps.end
  s.desks.apps.end = () => Promise.reject(new Error('made-up fault of a desk'))
  const turn = s.begin()!
  await use(turn, 'open', { path: '/' })
  await expect(turn.end()).rejects.toThrow('made-up fault')
  expect([s.running.now, s.made.appRuns(s.w.id)]).toEqual([0, false])
  s.desks.apps.end = real
  const next = s.begin()!
  expect((await use(next, 'open', { path: '/' })).failed).toBeUndefined()
  await next.end()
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

test('LW-s-15: too little memory for the app counts no failure; the goal waits for it, and who couldn’t look gets the part again', async () => {
  const note = 'Waits for memory: 9 GB are free, the app needs 16 GB'
  const real = fakeWorkApps()
  let isShort = true
  const start: WorkApps['start'] = (asked, signal) =>
    isShort
      ? Promise.reject(new AppWaits('This computer has 9 GB of free memory.', note))
      : real.start(asked, signal)
  s = await screens({ apps: { ...real, start } })
  const { w } = s
  w.room.free = false
  const later = async () => {
    w.clock.at += 61_000
    await w.look()
    return w.now()?.agent ?? null
  }
  // Again and again: that is nobody's fault.
  for (let n = 0; n < 3; n += 1) {
    const turn = s.begin()!
    const answer = await use(turn, 'open', { path: '/' })
    expect(answer).toMatchObject({ failed: true })
    expect(answer.text).toContain('9 GB of free memory')
    expect(answer.text).toContain('the goal waits')
    await turn.end()
    expect(appStuck(s.sqlite, w.id)).toBeNull()
    // While the agent still works, nothing waits.
    expect(seen(w).work.waitsMemory).toBeNull()
    await w.end({ reply: said('I couldn’t look.') })
    expect(seen(w)).toMatchObject({
      view: { state: 'running', round: 1, paused: null },
      work: { waitsMemory: note, waitsShort: false, waitsUntil: null },
    })
    expect(await later()).toBeNull()
    await w.restart()
    expect(await later()).toBeNull()
    w.room.free = true
    expect(await later()).toBe('atlas')
    expect(w.now()!.input).toContain('Open the app, look at what you couldn’t look at before')
    expect(seen(w).work.waitsMemory).toBeNull()
    w.room.free = false
  }
  // It was there after all, later in the same turn: nothing waits.
  const turn = s.begin()!
  await use(turn, 'open', { path: '/' })
  isShort = false
  expect((await use(turn, 'open', { path: '/' })).failed).toBeUndefined()
  await turn.end()
  await w.end({ reply: ask('birch', 'Look.') })
  expect(w.now()?.agent).toBe('birch')
})

test('LW-s-15: while it waits for memory, Stop works and "Go on" tries at once', async () => {
  const start = () => Promise.reject(new AppWaits('Too little.', 'Waits for memory'))
  s = await screens({ apps: { ...fakeWorkApps(), start } })
  const { w } = s
  w.room.free = false
  const turn = s.begin()!
  await use(turn, 'open', { path: '/' })
  await turn.end()
  await w.end({ reply: ask('birch', 'Look.') })
  // Who comes next may need the app too.
  expect([w.now(), seen(w).work.waitsMemory]).toEqual([null, 'Waits for memory'])
  await w.stop()
  expect(seen(w).work.waitsMemory).toBeNull()
  await w.goOn()
  expect(w.now()?.agent).toBe('birch')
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
  expect(await use(turn, 'open', { path: '/' })).toMatchObject({
    failed: true,
    text: expect.stringContaining('A person changed or turned off this screen') as string,
  })
  expect(s.running.starts).toBe(1)
})
