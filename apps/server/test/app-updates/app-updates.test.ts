import { APP_FILE_MAX, AppUpdatesSchema } from '@score/contract'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs' // prettier-ignore
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { newestApp } from '../../src/app-phone-update.ts'
import { AGAIN, createAppUpdates, SAID } from '../../src/domain/app-updates/app-updates.ts'
import { APP_KEY } from '../../src/domain/app-updates/key.ts'
import { newestRelease } from '../../src/domain/app-updates/releases.ts'
import { database } from '../prices/prices-helpers.ts'
import { madeUpApk, newKey } from './made-up-apk.ts'

// New versions of the phone app from GitHub (decision 282), with a made-up GitHub.

/** Each file that was read whole. */
const read = vi.hoisted(() => [] as string[])
vi.mock('../../src/domain/app-updates/app-file.ts', async (original) => {
  const real = await original<typeof import('../../src/domain/app-updates/app-file.ts')>()
  const withAppFile: typeof real.withAppFile = (folder, name, use) =>
    real.withAppFile(folder, name, (of, bytes) =>
      use(of, () => {
        read.push(join(folder, name))
        return bytes()
      }),
    )
  return { ...real, withAppFile }
})

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const NOW = Date.parse('2027-01-01T10:00:00.000Z')
const key = newKey()
const API = 'https://api.github.com/repos/made/up/releases'
const FILES = 'https://release-assets.githubusercontent.com/made/up?signed=x'

const homes: string[] = []
beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'Date'] })) // prettier-ignore
afterEach(() => {
  vi.useRealTimers()
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

const release = (build: number, over: object = {}) => ({
  ...{ tag_name: `app-v0.9.${build}-${build}`, draft: false, prerelease: false, body: 'words' },
  assets: [{ id: 1000 + build, name: `score-0.9.${build}-${build}.apk`, size: 1000 }],
  ...over,
})
const apk = (build: number, over: object = {}, by = key) =>
  madeUpApk(by, { build, version: `0.9.${build}`, ...over })

/** `files`: by the number of the asset. `random: 0`: the daily minute is midnight, the first look one minute after the start. */
function world(
  options: { key?: string | null; level?: number; network?: boolean; home?: string } = {},
) {
  const home = options.home ?? mkdtempSync(join(tmpdir(), 'score-app-updates-'))
  homes.push(home)
  const github = {
    list: [] as unknown,
    files: {} as { [id: number]: Buffer; 1021: Buffer },
    at: FILES,
    status: 200,
    /** The file never comes. */
    hangs: false,
  }
  const asked: { url: string; init: RequestInit; at: number }[] = []
  const errors: unknown[] = []
  const make = (level = options.level) =>
    createAppUpdates({
      ...{ db, home, repo: 'made/up', network: options.network ?? true, random: () => 0 },
      ...{ key: options.key === undefined ? key.print : options.key },
      ...(level === undefined ? {} : { level }),
      onError: (error) => void errors.push(error),
      async fetch(input, init) {
        const url = String(input)
        asked.push({ url, init: init!, at: Date.now() })
        const id = Number(/assets\/(\d+)$/.exec(url)?.[1] ?? last)
        last = id
        if (url.startsWith(`${API}?`)) return new Response(JSON.stringify(github.list), { status: github.status }) // prettier-ignore
        if (url.startsWith(`${API}/assets/`)) return new Response(null, { status: 302, headers: { location: github.at } }) // prettier-ignore
        if (github.hangs) return new Promise<Response>(() => {})
        return new Response(new Uint8Array(github.files[id] ?? Buffer.from('gone')))
      },
    })
  let last = 0
  const db = database()
  const updates = make()
  return {
    ...{ home, github, asked, errors, updates, make, folder: join(home, 'android-app-github') },
    status: async (of = updates) => AppUpdatesSchema.parse(await of.status()),
  }
}

test('the newest app of the releases is fetched, checked, kept and offered to a phone of the same key', async () => {
  const { github, asked, updates, status, folder, home } = world()
  github.list = [release(9), release(21), release(20)]
  github.files[1021] = apk(21)
  await updates.checkNow()
  expect(await status()).toEqual({
    ...{ on: true, setUp: true, checkedAt: new Date(NOW).toISOString(), held: null },
    ...{ ready: { version: '0.9.21', build: 21 }, lastProblem: null },
  })
  expect(asked.map(({ url }) => url)).toEqual([`${API}?per_page=100`, `${API}/assets/1021`, FILES])
  // Nothing but that it is Score, and no way of its own after a redirect.
  for (const { init } of asked) {
    expect(Object.keys(init.headers!).sort()).toEqual(['accept', 'user-agent'])
    expect(new Headers(init.headers).get('user-agent')).toBe('Score')
  }
  expect(asked.map(({ init }) => init.redirect)).toEqual(['error', 'manual', 'error'])
  expect(readdirSync(folder)).toEqual(['score-0.9.21-21.apk'])
  expect(statSync(join(folder, 'score-0.9.21-21.apk')).mode & 0o777).toBe(0o600)
  expect(statSync(folder).mode & 0o777).toBe(0o700)

  const app = newestApp(home, updates.forPhones)
  expect(await app.look(key.print)).toMatchObject({ build: 21, size: github.files[1021].length })
  expect((await app.take(key.print))!.bytes.equals(github.files[1021])).toBe(true)
  // The trial app, an app from before this, and one of another key: Android would refuse it there, so nobody hears of it.
  for (const other of [undefined, newKey().print, '', key.print.toUpperCase()])
    expect([await app.look(other), await app.take(other)]).toEqual([null, null])

  // Nothing newer: nothing is fetched again.
  await updates.checkNow()
  expect(asked).toHaveLength(4)
})

test('without a key no request ever goes out, and nothing in the folder is offered', async () => {
  for (const options of [{ key: null }, { network: false }]) {
    const { asked, updates, status, github } = world(options)
    github.list = [release(21)]
    updates.start()
    await vi.advanceTimersByTimeAsync(3 * DAY)
    await updates.checkNow()
    expect(asked).toEqual([])
    expect(await status()).toMatchObject({ setUp: options.key !== null, checkedAt: null })
    await updates.stop()
  }
  const { home, updates } = world()
  await updates.checkNow()
  const without = world({ key: null, home })
  mkdirSync(without.folder, { recursive: true })
  writeFileSync(join(without.folder, 'score-0.9.21-21.apk'), apk(21))
  expect(await without.updates.forPhones.look(key.print)).toBeNull()
  // The one in the repository is a fingerprint or none yet.
  expect(APP_KEY === null || /^[0-9a-f]{64}$/.test(APP_KEY)).toBe(true)
})

test('it looks a little after each start and then once a day, and not while it is switched off', async () => {
  const { updates, asked, status } = world()
  // The disk has its own time: the clock goes on when the look is over.
  const passes = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms)
    const until = Date.now()
    while ((await status()).checkedAt !== new Date(until).toISOString()) await new Promise(setImmediate) // prettier-ignore
  }
  updates.start()
  await vi.advanceTimersByTimeAsync(MINUTE - 1)
  expect(asked).toHaveLength(0)
  await passes(1)
  const midnight = Date.parse('2027-01-02T00:00:00.000Z')
  await passes(midnight - Date.now())
  await passes(DAY)
  expect(asked.map(({ at }) => at)).toEqual([NOW + MINUTE, midnight, midnight + DAY])
  updates.setOn(false)
  await vi.advanceTimersByTimeAsync(3 * DAY)
  expect(asked).toHaveLength(3)
  await updates.checkNow()
  expect(asked).toHaveLength(4)
  await updates.stop()
  await updates.checkNow()
  expect(asked).toHaveLength(4)
})

test('an app that needs a newer Score is kept and offered only once Score is that far', async () => {
  const { github, updates, status, make, folder, asked } = world({ level: 1 })
  github.list = [release(21)]
  Object.assign(github.files, { 1021: apk(21), 1022: apk(22, { needs: 2 }) })
  await updates.checkNow()
  github.list = [release(22), release(21)]
  await updates.checkNow()
  expect(await status()).toMatchObject({ ready: { build: 21 }, held: { build: 22 }, lastProblem: null }) // prettier-ignore
  expect((await updates.forPhones.look(key.print))!.build).toBe(21)
  expect(readdirSync(folder)).toHaveLength(2)
  const before = asked.length
  const newer = make(2)
  expect(await status(newer)).toMatchObject({ ready: { build: 22 }, held: null })
  await newer.checkNow()
  expect(asked.length).toBe(before + 1)
  // The older one went.
  expect(readdirSync(folder)).toEqual(['score-0.9.22-22.apk'])
})

test('what isn’t the owner’s, or isn’t what its name says, is never kept, and not fetched twice', async () => {
  const cases: [Buffer, string][] = [
    [apk(21, {}, newKey()), SAID.strange],
    [Buffer.from('<html>'), SAID.strange],
    // An older one of the owner's under a newer name.
    [apk(20), SAID.other],
    [apk(21, { version: '0.9.20' }), SAID.other],
    [apk(20, { version: '0.9.21' }), SAID.other],
    [apk(21, { app: 'app.score.other' }), SAID.other],
  ]
  for (const [bytes, sentence] of cases) {
    const { github, updates, status, folder, asked } = world()
    github.list = [release(21)]
    github.files[1021] = bytes
    await updates.checkNow()
    await updates.checkNow()
    expect(await status()).toMatchObject({ ready: null, held: null, lastProblem: sentence })
    expect(() => readdirSync(folder)).toThrow()
    expect(asked).toHaveLength(4)
  }
})

test('GitHub not there, refusing, sending elsewhere, or something else: a sentence, and what is kept stays', async () => {
  const { github, updates, status, asked } = world()
  github.list = [release(21)]
  github.files[1021] = apk(21)
  await updates.checkNow()
  const kept = await status()
  github.status = 403
  await updates.checkNow()
  expect(await status()).toEqual({ ...kept, lastProblem: SAID.unreached + AGAIN })
  // Off: it doesn't.
  updates.setOn(false)
  expect(await status()).toEqual({ ...kept, on: false, lastProblem: SAID.unreached })
  updates.setOn(true)
  github.status = 200
  for (const list of [{ message: 'x' }, 'x', null]) {
    github.list = list
    await updates.checkNow()
    expect(await status()).toEqual({ ...kept, lastProblem: SAID.unreadable + AGAIN })
  }
  github.list = [release(22)]
  for (const at of [
    'http://release-assets.githubusercontent.com/x',
    'https://release-assets.githubusercontent.com.example.org/x',
    'https://127.0.0.1/x',
    'file:///etc/passwd',
    '',
  ]) {
    // prettier-ignore
    github.at = at
    const before = asked.length
    await updates.checkNow()
    expect(await status()).toEqual({ ...kept, lastProblem: SAID.unreached + AGAIN })
    // The list and the question where it lies; nobody asks there.
    expect(asked.length - before, at).toBe(2)
  }
  github.list = [release(23, { assets: [{ id: 1023, name: 'score-0.9.23-23.apk', size: APP_FILE_MAX + 1 }] })] // prettier-ignore
  await updates.checkNow()
  expect((await status()).lastProblem).toBe(SAID.large)
  // Larger than it said.
  Object.assign(github, { list: [release(24)], at: FILES })
  github.files[1024] = Buffer.alloc(APP_FILE_MAX + 1)
  await updates.checkNow()
  expect(await status()).toMatchObject({ ready: { build: 21 }, lastProblem: SAID.large })
})

test('when Score stops while a file comes, nothing is stored and nothing is said of GitHub', async () => {
  const { github, updates, status, asked, folder } = world()
  github.list = [release(21)]
  github.hangs = true
  const look = updates.checkNow()
  while (asked.length < 3) await new Promise(setImmediate)
  await updates.stop()
  await look
  expect(await status()).toMatchObject({ checkedAt: null, lastProblem: null })
  expect(() => readdirSync(folder)).toThrow()
})

test('only a published release in the app’s own form counts', () => {
  expect(newestRelease([])).toBeNull()
  const wrong = [
    null,
    'x',
    { tag_name: 'app-v0.9.30-30' },
    release(30, { draft: true }),
    release(30, { prerelease: true }),
    release(30, { tag_name: 'v0.9.30' }),
    release(30, { tag_name: 'app-v0.9.30-30/../../x' }),
    release(30, { tag_name: 'x-app-v0.9.30-30' }),
    release(30, { assets: [] }),
    release(30, { assets: [{ id: 1, name: 'score-0.9.31-31.apk', size: 1 }] }),
    release(30, { assets: [{ id: '1/../2', name: 'score-0.9.30-30.apk', size: 1 }] }),
  ]
  expect(newestRelease(wrong)).toBeNull()
  expect(newestRelease([...wrong, release(9), release(10)])).toEqual({ version: '0.9.10', build: 10, asset: 1010, size: 1000 }) // prettier-ignore
})

test('a person’s own file is never touched, and counts as before', async () => {
  const { github, updates, home, folder } = world()
  const mine = join(home, 'android-app')
  mkdirSync(mine)
  for (const build of [5, 21]) writeFileSync(join(mine, `score-0.9.${build}-${build}.apk`), `mine ${build}`) // prettier-ignore
  mkdirSync(folder)
  const notes = ['notes.txt', 'score-0.9.1-1.apk.bak']
  for (const name of notes) writeFileSync(join(folder, name), 'x')
  writeFileSync(join(folder, '5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77.part'), 'half of it')
  github.list = [release(21)]
  github.files[1021] = apk(21)
  await updates.checkNow()
  const app = newestApp(home, updates.forPhones)
  // The same number: the one that Score has checked, for a phone that can take it. Only the chosen file is read.
  for (const [signer, bytes, path] of [
    [key.print, github.files[1021], join(folder, 'score-0.9.21-21.apk')],
    [undefined, Buffer.from('mine 21'), join(mine, 'score-0.9.21-21.apk')],
  ] as const) {
    expect((await app.look(signer))!.size).toBe(bytes.length)
    read.length = 0
    expect((await app.take(signer))!.bytes.equals(bytes)).toBe(true)
    expect(read).toEqual([path])
  }
  github.list = [release(22)]
  github.files[1022] = apk(22)
  await updates.checkNow()
  expect((await app.look(key.print))!.build).toBe(22)
  // An app that says nothing of its key goes on as ever.
  expect((await app.look())!.build).toBe(21)
  expect(readdirSync(mine).sort()).toEqual(['score-0.9.21-21.apk', 'score-0.9.5-5.apk'])
  expect(readdirSync(folder).sort()).toEqual([...notes, 'score-0.9.22-22.apk'].sort())
})

test('a kept file that was changed on the disk is offered no more', async () => {
  const { github, updates, status, folder } = world()
  github.list = [release(21)]
  github.files[1021] = apk(21)
  await updates.checkNow()
  const path = join(folder, 'score-0.9.21-21.apk')
  const bytes = readFileSync(path)
  bytes[40]! ^= 1
  writeFileSync(path, bytes)
  expect((await status()).ready).toBeNull()
  expect(await updates.forPhones.take(key.print)).toBeNull()
  // The next look brings it back.
  await updates.checkNow()
  expect((await status()).ready).toEqual({ version: '0.9.21', build: 21 })
  // Changed so that its size and time don't show it: the bytes that go out are looked at once more.
  utimesSync(path, 5, 5)
  expect((await status()).ready).not.toBeNull()
  writeFileSync(path, bytes)
  utimesSync(path, 5, 5)
  expect((await status()).ready).not.toBeNull()
  expect(await updates.forPhones.take(key.print)).toBeNull()
})

test('when it can’t be stored the page says so, and nothing half written stays', async () => {
  const { github, updates, status, home, errors } = world()
  github.list = [release(21)]
  github.files[1021] = apk(21)
  chmodSync(home, 0o500)
  await updates.checkNow()
  chmodSync(home, 0o700)
  expect((await status()).lastProblem).toBe(SAID.unkept)
  expect(errors).toHaveLength(1)
  expect(readdirSync(home)).toEqual([])
})

test('who asks GitHub: every mix of the key, the network, the switch and a press', async () => {
  for (let mix = 0; mix < 16; mix += 1) {
    const [hasKey, network, on, press] = [1, 2, 4, 8].map((bit) => (mix & bit) > 0) as [boolean, boolean, boolean, boolean] // prettier-ignore
    const { updates, asked, status } = world({ network, ...(hasKey ? {} : { key: null }) })
    // Without it the page's button is a 409.
    expect(updates.asks).toBe(hasKey && network)
    updates.setOn(on)
    updates.start()
    if (press) await updates.checkNow()
    await vi.advanceTimersByTimeAsync(DAY)
    expect(asked.length > 0, String(mix)).toBe(hasKey && network && (on || press))
    for (const { url } of asked)
      expect(url).toMatch(/^https:\/\/api\.github\.com\/repos\/made\/up\//)
    expect((await status()).on).toBe(on)
    await updates.stop()
  }
})

test('who is offered a fetched app: every mix of what it needs, what Score has, and who signed the phone’s app', async () => {
  for (const needs of [1, 2, 3]) {
    const { github, updates, make, home } = world({ level: 1 })
    github.list = [release(21)]
    github.files[1021] = apk(21, { needs })
    await updates.checkNow()
    for (const level of [1, 2, 3])
      for (const signer of [key.print, newKey().print, undefined]) {
        const phones = newestApp(home, make(level).forPhones)
        const there = needs <= level && signer === key.print
        expect([!!(await phones.look(signer)), !!(await phones.take(signer))]).toEqual([
          there,
          there,
        ])
      }
  }
})
