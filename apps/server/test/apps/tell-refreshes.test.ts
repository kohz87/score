import { expect, test, vi } from 'vitest'
import { listApps } from '../../src/apps/store.ts'
import { HOURLY, MIN, refreshDesk } from './refresh-helpers.ts'

// An open page reads its app again when it is told of it (`app.upserted`). So whatever ends a refresh badly has to tell it.
const told = (d: ReturnType<typeof refreshDesk>) =>
  d.events.splice(0).flatMap((event) => (event.type === 'app.upserted' ? [event.data.id] : []))

test('a refresh that failed is told of once, and again when one works', async () => {
  const d = refreshDesk()
  const [opened] = [await d.make('on_open'), await d.make(undefined, 'other')]
  await d.apps.tellRefreshes()
  told(d)
  await d.apps.refresh(opened, 'opened')
  told(d)
  await d.apps.tellRefreshes()
  expect(told(d)).toEqual([])

  d.turn('', 'failed')
  await d.apps.tellRefreshes()
  expect(told(d)).toEqual([opened])
  expect(d.apps.read(opened).refreshProblem).toBe('The last refresh failed: This run failed')
  await d.apps.tellRefreshes()
  expect(told(d)).toEqual([])

  d.clock.now += 60 * MIN
  expect((await d.apps.refresh(opened, 'opened')).started).toBe(true)
  d.turn()
  told(d)
  await d.apps.tellRefreshes()
  expect(told(d)).toEqual([opened])
})

test('work that is paused is told of, a deleted app is not', async () => {
  const d = refreshDesk()
  const [kept, gone] = [await d.make('on_open'), await d.make('on_open', 'other')]
  await d.apps.tellRefreshes()
  d.pause(true)
  await d.apps.remove(gone)
  told(d)
  await d.apps.tellRefreshes()
  expect(told(d)).toEqual([kept])
})

test('a job that renews an app tells it as soon as its run is stored as ended', async () => {
  const d = refreshDesk()
  const id = await d.make(HOURLY)
  d.clock.now += 60 * MIN
  await d.tick()
  d.turn('', 'failed')
  told(d)
  await d.tick()
  expect(told(d)).toEqual([id])
  expect(d.apps.read(id).refreshProblem).toBe('The last refresh failed: This run failed')
})

test('an app that can’t be read keeps no other from being told of, is logged once, and can be deleted', async () => {
  const d = refreshDesk()
  const [bad, good] = [await d.make('on_open'), await d.make('on_open', 'other')]
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await d.apps.refresh(good, 'opened')
  d.turn('', 'failed')
  d.db.sqlite.prepare("UPDATE apps SET refresh = '{}' WHERE id = ?").run(bad)
  told(d)
  for (let n = 0; n < 3; n++) await d.apps.tellRefreshes()
  expect(told(d)).toEqual([good])
  expect(log.mock.calls).toEqual([[expect.stringContaining(`App ${bad} can’t be read`)]])
  log.mockRestore()
  // It is listed as one that nothing renews.
  expect(listApps(d.db.sqlite)).toContainEqual(
    expect.objectContaining({ id: bad, refresh: 'never' }),
  )
  await d.apps.remove(bad)
  expect(listApps(d.db.sqlite).map(({ id }) => id)).toEqual([good])
})
