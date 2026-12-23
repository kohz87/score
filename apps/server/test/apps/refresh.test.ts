import { expect, test } from 'vitest'
import { AppRefreshResponseSchema } from '@score/contract'
import { DAY, detailOf, say, START } from './helpers.ts'
import { HOURLY, iso, MIN, MONDAYS, refreshDesk } from './refresh-helpers.ts'

// RT.U3-5: what "Keeping it fresh" does, choice by choice.

const no = (reason: string) => ({ started: false, reason })
const yes = { started: true }

test('“Every Monday” is an ordinary repeating job in the app’s chat, which can be seen, changed and run in Workflows', async () => {
  const d = refreshDesk()
  const id = await d.make()
  const app = detailOf(await d.send('PATCH', `/api/apps/${id}`, { refresh: MONDAYS }))
  const job = d.job(id)!
  expect(app).toMatchObject({ refresh: { job }, refreshProblem: null })
  const [listed] = await d.workflows.listRoutines('designer')
  expect(listed).toMatchObject({
    ...{ id: job, title: 'Refresh “costs”', enabled: true, ...MONDAYS },
    ...{ nextRunAt: '2026-12-28T08:00:00.000Z', deliverTo: { roomId: 'standup' } },
  })
  expect(listed!.description).toContain(`“costs” (\`${id}\`) with apps.set_data. What it shows:`)

  d.clock.now = Date.parse('2026-12-28T08:00:00.000Z')
  await d.tick()
  expect(d.turns()).toMatchObject([{ agent_id: 'designer', room_id: 'standup', state: 'pending' }])
  expect(d.turns()[0]!.input).toContain('This runs by itself: every Monday at 08:00.')
  // Opening it starts nothing beside the schedule; the button doesn't either while one runs.
  expect(await d.apps.refresh(id, 'opened')).toEqual(no('A schedule renews this app.'))
  expect(await d.apps.refresh(id, 'asked')).toEqual(no('A refresh of this app is running already.'))
  d.turn()
  await d.tick()
  expect(d.apps.read(id).refreshProblem).toBe(null)
  expect(await d.apps.refresh(id, 'asked')).toEqual(yes)
  expect(d.turns()).toHaveLength(2)

  // Another time is a change of the same job, and it goes on after a person turned it off.
  await d.workflows.patchRoutine(job, { enabled: false })
  expect(d.apps.read(id).refreshProblem).toBe('Its repeating job is turned off in Workflows.')
  await d.choose(id, HOURLY)
  expect(d.job(id)).toBe(job)
  expect(d.jobView(job)).toMatchObject({ enabled: true, schedule: 'every 1h' })
})

test('the job’s texts follow a new name of the app, but for what a person wrote', async () => {
  const d = refreshDesk()
  const id = await d.make(HOURLY)
  const job = d.job(id)!
  await d.apps.change(id, { name: 'Spend' })
  expect(d.jobView(job)).toMatchObject({ title: 'Refresh “Spend”' })
  expect(d.jobView(job)!.description).toContain('the app “Spend”')
  await d.workflows.patchRoutine(job, { prompt: 'Look at the invoices.' })
  await d.apps.change(id, { name: 'Money', refresh: MONDAYS })
  expect(d.jobView(job)).toMatchObject({ title: 'Refresh “Money”', description: 'Look at the invoices.' }) // prettier-ignore
})

test('the job works in the agent’s Direct chat when it can’t work in the app’s', async () => {
  const d = refreshDesk()
  d.db.sqlite.exec("UPDATE rooms SET archived = 1 WHERE id = 'standup'")
  const id = await d.make(HOURLY)
  expect(d.jobView(d.job(id)!)).toMatchObject({ deliverTo: null })
  d.clock.now += 60 * MIN
  await d.tick()
  expect(d.turns()).toMatchObject([{ room_id: 'direct' }])
})

test('“When I open it” starts one turn of the maker’s in its Direct chat, for two windows too, and again after 15 minutes', async () => {
  const d = refreshDesk()
  const id = await d.make('on_open')
  const open = () => d.send('POST', `/api/apps/${id}/refresh`, { why: 'opened' })
  const both = await Promise.all([open(), open()])
  const answers = both.map((answer) => AppRefreshResponseSchema.parse(answer.json()))
  expect(answers).toEqual([yes, no('A refresh of this app is running already.')])
  expect(d.dispatched()).toBe(1)
  expect(d.turns()).toMatchObject([{ agent_id: 'designer', room_id: 'direct' }])
  expect(d.turns()[0]!.input).toContain(id)
  d.turn()
  const soon = no('This app was refreshed less than 15 minutes ago.')
  d.clock.now = START + 15 * MIN - 1
  expect(await d.apps.refresh(id, 'opened')).toEqual(soon)
  d.clock.now += 1
  expect(await d.apps.refresh(id, 'opened')).toEqual(yes)
  d.turn()
  // The button doesn't wait, and the opening after it does.
  expect(await d.apps.refresh(id, 'asked')).toEqual(yes)
  d.turn()
  expect(await d.apps.refresh(id, 'opened')).toEqual(soon)
  // Set while the clock was a day ahead.
  d.clock.now -= DAY
  expect(await d.apps.refresh(id, 'opened')).toEqual(yes)
  expect(d.turns()).toHaveLength(4)
})

test('“Never” and a workflow’s schedule start nothing, and reading an app never does', async () => {
  const d = refreshDesk()
  const id = await d.make()
  const never = no('This app isn’t kept fresh. Choose how in its settings.')
  for (const why of ['opened', 'asked'] as const)
    expect(await d.apps.refresh(id, why)).toEqual(never)
  await expect(d.choose(id, { recipeSchedule: 'wf' })).rejects.toMatchObject({ status: 409 })
  const agents = JSON.stringify([{ agentId: 'builder', incarnation: 'x' }])
  d.db.sqlite
    .prepare(
      `INSERT INTO recipe_schedules (workflow_id, schedule, timezone, room_id, enabled, agent_map, anchor_at, set_at)
       VALUES ('wf', '0 8 * * *', 'UTC', 'standup', 1, ?, 'x', 'x')`,
    )
    .run(agents)
  expect(await d.choose(id, { recipeSchedule: 'wf' })).toMatchObject({
    ...{ refresh: { recipeSchedule: 'wf' }, refreshProblem: null },
  })
  expect(d.renewers(id)).toEqual(['designer', 'builder'])
  expect((await d.apps.refresh(id, 'opened')).started).toBe(false)
  expect((await d.apps.refresh(id, 'asked')).started).toBe(false)
  const problem = (change: string) => {
    d.db.sqlite.exec(`UPDATE recipe_schedules SET ${change}`)
    return d.apps.read(id).refreshProblem
  }
  expect(problem("last_at = '2026-12-23T08:00:00.000Z', last_outcome = 'failed', last_reason = 'Work was paused.'")).toBe('The last refresh failed: Work was paused.') // prettier-ignore
  expect(problem("last_outcome = 'missed', last_reason = NULL")).toBe('The last refresh didn’t run: its time was missed.') // prettier-ignore
  expect(problem('enabled = 0')).toBe('The schedule of its workflow is turned off.')
  d.db.sqlite.exec('DELETE FROM recipe_schedules')
  expect(d.apps.read(id)).toMatchObject({
    refresh: 'never',
    refreshProblem:
      'Its workflow has no schedule any more, so nothing renews this app. Choose again how to keep it fresh.',
  })
  await d.choose(id, 'on_open')
  for (const url of ['', `/${id}`, `/${id}/data`, `/${id}/versions/1/page?still=1`])
    expect((await d.send('GET', `/api/apps${url}`)).statusCode).toBe(200)
  await d.tick()
  expect(d.turns()).toEqual([])
})

test('a job that a person deletes in Workflows sets the app to “Never” with a sentence, and doesn’t come back with the app', async () => {
  const d = refreshDesk()
  const id = await d.make(HOURLY)
  const job = d.job(id)!
  await d.ingest.flushListeners()
  d.events.length = 0
  await d.workflows.deleteRoutine(job)
  await d.ingest.flushListeners()
  expect(d.events).toMatchObject([{ type: 'app.upserted', data: { id, refresh: 'never' } }])
  expect(d.apps.list()).toMatchObject([{ refresh: 'never' }])
  expect(d.apps.read(id)).toMatchObject({
    refresh: 'never',
    refreshProblem:
      'Its repeating job was deleted, so nothing renews this app. Choose again how to keep it fresh.',
  })
  await d.apps.remove(id)
  await d.apps.undelete(id)
  expect(d.jobView(job)).toBe(null)
  expect(d.apps.read(id)).toMatchObject({ refresh: 'never', refreshProblem: null })
  await d.choose(id, HOURLY)
  expect(d.job(id)).not.toBe(job)
})

test('the job goes with its app and comes back with it, as it was', async () => {
  const d = refreshDesk()
  const [on, off] = [await d.make(HOURLY), await d.make(HOURLY, 'off')]
  await d.workflows.patchRoutine(d.job(off)!, { enabled: false })
  const [onJob, offJob] = [d.job(on)!, d.job(off)!]
  for (const id of [on, off]) await d.apps.remove(id)
  expect(await d.workflows.listRoutines('designer')).toEqual([])
  d.clock.now += 3 * 60 * MIN
  await d.tick()
  await expect(d.workflows.runRoutine(offJob)).rejects.toMatchObject({ status: 404 })
  await expect(d.apps.refresh(on, 'asked')).rejects.toMatchObject({ status: 404 })
  for (const id of [on, off]) await d.apps.undelete(id)
  // What came due meanwhile isn't made up for.
  expect(d.jobView(onJob)).toMatchObject({ enabled: true, pausedReason: null, nextRunAt: iso(START + 4 * 60 * MIN) }) // prettier-ignore
  expect(d.jobView(offJob)).toMatchObject({ enabled: false })
  expect(d.turns()).toEqual([])
  // Its agent has left meanwhile: the job is back, off, and says why.
  await d.apps.remove(on)
  d.db.sqlite.exec(`UPDATE agent_profiles SET removed_at = '${iso(START)}' WHERE id = 'designer'`)
  await d.apps.undelete(on)
  expect(d.apps.read(on).refreshProblem).toBe(
    'Its repeating job was turned off: This agent was removed.',
  )
})

test('a run that goes on while the choice changes is still the app’s: no second one starts beside it', async () => {
  const d = refreshDesk()
  const id = await d.make('on_open')
  await d.apps.refresh(id, 'opened')
  const first = d.begin()!
  // The job takes the turn over as its first run.
  await d.choose(id, HOURLY)
  d.clock.now += 60 * MIN
  await d.tick()
  expect(d.fires(d.job(id)!)).toMatchObject([
    { outcome: 'started' },
    { outcome: 'skipped', reason: 'The last run hasn’t finished.' },
  ])
  // That one brings the data: nothing is wrong.
  expect(d.apps.read(id).refreshProblem).toBe(null)
  d.end(first)
  d.clock.now += 60 * MIN
  await d.tick()
  expect(d.turns()).toHaveLength(2)
  // And back: the job is gone, its run isn't.
  await d.choose(id, 'on_open')
  d.clock.now += 60 * MIN
  expect(await d.apps.refresh(id, 'asked')).toEqual(no('A refresh of this app is running already.'))
  d.turn()
  expect(await d.apps.refresh(id, 'opened')).toEqual(yes)
})

test('the app says why the last refresh went wrong, in the run’s own sentence', async () => {
  const d = refreshDesk()
  const [opened, hourly] = [await d.make('on_open'), await d.make(HOURLY, 'hourly')]
  const problem = (id: string) => d.apps.read(id).refreshProblem
  await d.apps.refresh(opened, 'opened')
  expect(problem(opened)).toBe(null)
  d.turn('', 'failed')
  expect(problem(opened)).toBe('The last refresh failed: This run failed')
  d.clock.now += 60 * MIN
  await d.tick()
  d.turn('', 'failed')
  await d.tick()
  expect(problem(hourly)).toBe('The last refresh failed: This run failed')
  await d.apps.refresh(opened, 'opened')
  d.turn()
  expect(problem(opened)).toBe(null)
})

test('while the team is paused or Score is held nothing starts, and the app says so', async () => {
  const d = refreshDesk()
  const ids = [await d.make('on_open'), await d.make(HOURLY, 'hourly')]
  d.pause(true)
  const paused = 'Work is paused, so nothing renews this app right now.'
  for (const id of ids) {
    expect(d.apps.read(id)).toMatchObject({ refreshProblem: paused, paused: true })
    expect((await d.apps.refresh(id, 'asked')).started).toBe(false)
  }
  expect(await d.apps.refresh(ids[0]!, 'opened')).toEqual(no(paused))
  d.clock.now += 60 * MIN
  await d.tick()
  d.pause(false)
  expect(d.apps.read(ids[1]!).refreshProblem).toBe(
    'The last refresh didn’t run: Paused from Score.',
  )
  d.held.why = 'Something is unclear.'
  for (const id of ids)
    expect(await d.apps.refresh(id, 'asked')).toEqual(no('Something is unclear.'))
  d.held.why = null
  expect(d.turns()).toEqual([])
  // It wasn't counted as an opening.
  expect(await d.apps.refresh(ids[0]!, 'opened')).toEqual(yes)
})

test('an agent that has left or may not write in Score is never paid for a turn that can bring nothing', async () => {
  const d = refreshDesk()
  const id = await d.make('on_open')
  const without = await d.make(undefined, 'other')
  d.access.patch('designer', { writesEnabled: false })
  const cannot =
    'designer can’t bring new data yet: turn on reading and writing under “Score access” in its settings.'
  expect(await d.apps.refresh(id, 'opened')).toEqual(no(cannot))
  expect(d.apps.read(id).refreshProblem).toBe(cannot)
  for (const wish of ['on_open', HOURLY] as const)
    await expect(d.choose(without, wish)).rejects.toMatchObject({ status: 409, message: cannot })
  d.db.sqlite.exec(`UPDATE agent_profiles SET removed_at = '${iso(START)}' WHERE id = 'designer'`)
  const nobody = 'There is no agent that could renew this app.'
  expect(await d.apps.refresh(id, 'opened')).toEqual(no(nobody))
  await expect(d.choose(without, HOURLY)).rejects.toMatchObject({ message: nobody })
  expect(d.apps.read(without).refresh).toBe('never')
  expect(d.turns()).toEqual([])
  // Saved again from builder's message, the app has a maker again.
  say(d, { id: 'again', agentId: 'builder' })
  await d.apps.saveVersion(id, { ...d.put('costs.html', '<p>2</p>'), messageId: 'again' })
  expect(await d.apps.refresh(id, 'opened')).toEqual(yes)
  expect(d.turns()).toMatchObject([{ agent_id: 'builder' }])
})
