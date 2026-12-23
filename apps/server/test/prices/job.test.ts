import fc from 'fast-check'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPriceJob, TOO_LARGE, UNREACHABLE } from '../../src/domain/prices/job.ts'
import { UNREADABLE_LIST } from '../../src/domain/prices/parse.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { dir } from '../db-helpers.ts'
import { addProvider, database, iso, listText, NOW, row } from './prices-helpers.ts'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const NOON = Date.parse('2026-12-23T12:00:00.000Z')
const listed = () => new Response(listText([row()]))

beforeEach(() => void vi.useFakeTimers({ now: NOW }))
afterEach(() => void vi.useRealTimers())

/** A job whose daily minute is noon, and the times at which it asked. */
function world(answer: (signal: AbortSignal) => Response | Promise<Response> = listed) {
  const db = database()
  const store = createPriceStore(db)
  const asked: number[] = []
  const requests: [unknown, RequestInit | undefined][] = []
  const errors: unknown[] = []
  let reply = answer
  const job = createPriceJob({
    db,
    random: () => 0.5,
    fetch: async (url, init) => {
      asked.push(Date.now())
      requests.push([url, init])
      return reply(init!.signal!)
    },
    onError: (error) => errors.push(error),
    bundledFile: join(dir, 'bundled.json'),
  })
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  return {
    db,
    store,
    asked,
    requests,
    errors,
    job,
    wait,
    answer: (next: typeof answer) => (reply = next),
  }
}

test('it asks at the start when there is no list, then once a day at its minute', async () => {
  const { job, asked, store, wait, errors } = world()
  job.start()
  job.start()
  await wait(3 * DAY)
  expect(asked).toEqual([NOW, NOON, NOON + DAY, NOON + 2 * DAY])
  expect(store.priceStatus(Date.now())).toMatchObject({ source: 'models.dev', lastProblem: null })
  expect(errors).toEqual([])
  await job.stop()
  await wait(3 * DAY)
  expect(asked).toHaveLength(4)
})

test('a start asks at once only when the last good check is older than a day, or in the future', async () => {
  for (const [age, first] of [
    [DAY - 1, NOON],
    [DAY + 1, NOW],
    [-HOUR, NOW],
  ] as const) {
    vi.setSystemTime(NOW)
    const { job, asked, store, wait } = world()
    store.saveList('models.dev', 'x', { ok: true, rows: [] }, iso(NOW - age))
    job.start()
    await wait(2 * HOUR)
    expect(asked[0]).toBe(first)
    await job.stop()
  }
})

test('after a failure it asks again after 1 h, after 6 h more, and then the next day', async () => {
  const { job, asked, store, wait, answer } = world(() => new Response('no', { status: 503 }))
  job.start()
  await wait(DAY + 3 * HOUR)
  const nextNoon = NOON + DAY
  expect(asked).toEqual([NOW, NOW + HOUR, NOW + 7 * HOUR, nextNoon, nextNoon + HOUR])
  expect(store.priceStatus(Date.now()).lastProblem).toBe(UNREACHABLE)
  answer(listed)
  await wait(DAY)
  // The second try after the failure worked, so the next one is the daily one again.
  expect(asked.slice(5)).toEqual([nextNoon + 7 * HOUR, nextNoon + DAY])
  expect(store.priceStatus(Date.now()).lastProblem).toBeNull()
  await job.stop()
})

test('each way a check fails has its own sentence, and nothing the other side said', async () => {
  const { job, store, wait, answer } = world(() => Promise.reject(new Error('made-up detail')))
  const problem = () => store.priceStatus(Date.now()).lastProblem
  expect(await job.checkNow()).toEqual({ ok: false, reason: UNREACHABLE })
  expect(problem()).toBe(UNREACHABLE)
  answer(() => new Response('<p>made-up detail</p>'))
  expect(await job.checkNow()).toEqual({ ok: false, reason: UNREADABLE_LIST })
  expect(problem()).toBe(UNREADABLE_LIST)
  answer(() => new Response(new Uint8Array(20 * 1024 * 1024 + 1)))
  expect(await job.checkNow()).toEqual({ ok: false, reason: TOO_LARGE })
  expect(problem()).toBe(TOO_LARGE)
  // A server that sends a byte now and then is given up after a minute.
  answer(
    () =>
      new Response(
        new ReadableStream({
          async pull(controller) {
            await new Promise((resolve) => setTimeout(resolve, 5000))
            controller.enqueue(new Uint8Array([32]))
          },
        }),
      ),
  )
  const slow = job.checkNow()
  await wait(60_000)
  expect(await slow).toEqual({ ok: false, reason: UNREACHABLE })
  answer(listed)
  expect(await job.checkNow()).toEqual({ ok: true })
  expect(problem()).toBeNull()
})

test('two checks at once make one request and get one answer', async () => {
  const { job, asked } = world()
  const [first, second] = await Promise.all([job.checkNow(), job.checkNow()])
  expect(second).toBe(first)
  expect(asked).toHaveLength(1)
  await job.checkNow()
  expect(asked).toHaveLength(2)
})

test('stop ends a running request and writes nothing afterwards', async () => {
  let aborted = false
  const { job, db, asked } = world(
    (signal) =>
      new Promise(() => signal.addEventListener('abort', () => (aborted = true), { once: true })),
  )
  const running = job.checkNow()
  const meta = () => db.sqlite.prepare('SELECT * FROM meta ORDER BY key').all()
  const before = meta()
  await job.stop()
  expect(aborted).toBe(true)
  expect((await running).ok).toBe(false)
  expect(meta()).toEqual(before)
  expect((await job.checkNow()).ok).toBe(false)
  expect(asked).toHaveLength(1)
})

test('switched off it asks only when a person does; switched on it goes on by itself', async () => {
  const { job, asked, store, wait } = world()
  store.setUpdateDaily(false)
  job.start()
  await wait(3 * DAY)
  expect(asked).toEqual([])
  expect(await job.checkNow()).toEqual({ ok: true })
  await wait(2 * DAY)
  expect(asked).toHaveLength(1)
  store.setUpdateDaily(true)
  await wait(DAY)
  expect(asked).toHaveLength(2)
  await job.stop()
})

test('an error of its own goes to onError, and the next day it asks again', async () => {
  const { job, asked, db, errors, wait } = world()
  db.sqlite.exec('ALTER TABLE price_versions RENAME TO elsewhere')
  job.start()
  await wait(0)
  expect(errors).toHaveLength(1)
  db.sqlite.exec('ALTER TABLE elsewhere RENAME TO price_versions')
  await wait(HOUR)
  expect(asked).toHaveLength(2)
  expect(errors).toHaveLength(1)
  await job.stop()
})

test('the request says nothing about this installation, whatever is stored in it (R2-6b, property)', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.stringMatching(/^[a-z]{3,12}$/),
      fc.double({ min: 0, max: 1000, noNaN: true }),
      fc.boolean(),
      fc.integer({ min: 0, max: 400 * DAY }),
      async (id, inputUsd, daily, age) => {
        const { job, db, store, requests } = world()
        addProvider(db, id, 'person', { origin: `https://${id}.example` })
        const none = { cacheReadUsd: null, cacheWriteUsd: null }
        store.savePersonPrice(id, { model: id, inputUsd, outputUsd: 1, ...none }, iso(NOW))
        store.saveList('models.dev', id, { ok: true, rows: [] }, iso(NOW - age))
        store.setUpdateDaily(daily)
        await job.checkNow()
        const [url, init] = requests[0]!
        expect(requests).toHaveLength(1)
        expect(url).toBe('https://models.dev/api.json')
        const { signal, ...sent } = init!
        expect(signal).toBeInstanceOf(AbortSignal)
        expect(sent).toEqual({ headers: { 'User-Agent': 'Score' }, redirect: 'error' })
        await job.stop()
      },
    ),
    { numRuns: 20 },
  )
})

test('the bundled list counts only while it is newer than the one in use, and ends a held price', async () => {
  const { job, store, errors, answer } = world()
  const bundle = (at: number, inputUsd: number, model = 'made-up-large') => {
    const list = JSON.parse(listText([row({ inputUsd, model })])) as unknown
    writeFileSync(join(dir, 'bundled.json'), JSON.stringify({ fetchedAt: iso(at), list }))
    job.loadBundled()
    return store.listInUse()?.map((price) => price.inputUsd)
  }
  job.loadBundled()
  expect(store.listInUse()).toBeNull()
  expect(bundle(NOW - 9 * DAY, 1)).toEqual([1])
  expect(store.priceStatus(NOW)).toMatchObject({ source: 'bundled', stale: true })
  expect(bundle(NOW - 9 * DAY, 2)).toEqual([1])
  expect(bundle(NOW - 8 * DAY, 2)).toEqual([2])
  // A download that moved too far is held; the same price in a newer bundled list is taken.
  vi.setSystemTime(NOW - 7 * DAY)
  answer(() => new Response(listText([row({ inputUsd: 50 })])))
  expect(await job.checkNow()).toEqual({ ok: true })
  expect(store.listInUse()).toMatchObject([{ inputUsd: 2 }])
  expect(store.priceStatus(NOW).held).toBe(1)
  expect(bundle(NOW - 8 * DAY, 50)).toEqual([2])
  expect(bundle(NOW - 6 * DAY, 50)).toEqual([50])
  expect(store.priceStatus(NOW).held).toBe(0)
  expect(errors).toEqual([])
  // Too many models missing still refuses it.
  expect(bundle(NOW, 3, 'another')).toEqual([50])
  expect(String(errors[0])).toContain('lacks 1 of 1 models')
  writeFileSync(join(dir, 'bundled.json'), '{')
  job.loadBundled()
  expect(errors).toHaveLength(2)
})

test('R2-13g: a release with a newer price list ends a held price, though the daily list is newer still', async () => {
  const { job, store, errors, answer } = world()
  const two = (large: number, small: number) =>
    listText([
      row({ inputUsd: large, model: 'made-up-large' }),
      row({ inputUsd: small, model: 'made-up-small' }),
    ])
  const release = (at: number, large: number) => {
    const list = JSON.parse(two(large, 9)) as unknown
    writeFileSync(join(dir, 'bundled.json'), JSON.stringify({ fetchedAt: iso(at), list }))
    job.loadBundled()
  }
  const prices = () =>
    Object.fromEntries(store.listInUse()!.map((price) => [price.model, price.inputUsd]))
  const day = async (n: number, large: number, small: number) => {
    vi.setSystemTime(NOW + n * DAY)
    answer(() => new Response(two(large, small)))
    expect(await job.checkNow()).toEqual({ ok: true })
  }
  await day(0, 2, 1)
  await day(2, 50, 1)
  expect(prices()).toEqual({ 'made-up-large': 2, 'made-up-small': 1 })
  // Made before the last list that still had the old price: it says nothing about the move.
  release(NOW - DAY, 50)
  // Its price hasn't moved: nothing is confirmed.
  release(NOW + DAY, 2)
  expect(store.priceStatus(Date.now()).held).toBe(1)
  const { fetchedAt } = store.priceStatus(Date.now())
  release(NOW + DAY, 48)
  // Only the held one is taken; the rest of the daily list and its age stay.
  expect(prices()).toEqual({ 'made-up-large': 48, 'made-up-small': 1 })
  expect(store.priceStatus(Date.now())).toMatchObject({ held: 0, fetchedAt })
  release(NOW + DAY, 48)
  await day(3, 50, 1)
  expect(prices()).toEqual({ 'made-up-large': 50, 'made-up-small': 1 })
  expect(store.priceStatus(Date.now()).held).toBe(0)
  expect(errors).toEqual([])
})

test('the daily job deletes old lists, once a day, also while the daily check is off', async () => {
  const { job, store, db, wait, errors } = world()
  store.setUpdateDaily(false)
  const save = () => {
    for (let i = 0; i < 40; i++)
      store.saveList('models.dev', `${Math.random()}`, { ok: false, reason: 'No.' }, iso(NOW))
  }
  const count = () => db.sqlite.prepare('SELECT count(*) AS n FROM price_versions').get()
  save()
  job.start()
  await wait(1)
  expect(count()).toEqual({ n: 30 })
  save()
  // Noon of the same day, then the next.
  await wait(NOON - NOW)
  expect(count()).toEqual({ n: 70 })
  await wait(DAY)
  expect(count()).toEqual({ n: 30 })
  expect(errors).toEqual([])
  await job.stop()
})
