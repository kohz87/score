import { AppHelloSchema } from '@score/contract'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { newestApp } from '../../src/app-phone-update.ts'
import { linkPhone, withDoor } from './door-helpers.ts'

// Which app Score has ready for the phones: one file that a person put into one folder, and nothing else of the disk.

const made: string[] = []
afterEach(() => made.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true })))
function home() {
  const path = mkdtempSync(join(tmpdir(), 'score-app-update-'))
  made.push(path)
  const folder = join(path, 'android-app')
  mkdirSync(folder)
  const put = (name: string, words: string) => writeFileSync(join(folder, name), words)
  return { path, folder, put, app: newestApp(path) }
}
const hash = (words: string) => createHash('sha256').update(words).digest('hex')

test('the highest build counts, by its number and not by its letters', async () => {
  const { put, app } = home()
  expect(await app.look()).toBeNull()
  put('score-0.1.0-2.apk', 'two')
  put('score-0.2.0-10.apk', 'ten')
  put('score-9.9.9-9.apk', 'nine')
  expect(await app.look()).toEqual({ build: 10, version: '0.2.0', size: 3, sha256: hash('ten') })
  expect((await app.take())!.bytes.toString()).toBe('ten')
})

test('no other name, no link, no folder and no empty or huge file is an app', async () => {
  const { path, folder, put, app } = home()
  writeFileSync(join(path, 'secret'), 'secret')
  for (const name of [
    'app.apk',
    'score-1-1.apk',
    'score-1.0-0.apk',
    'score-1.0-1.apk.part',
    'score-1.0-01.apk',
    'x-score-1.0-1.apk',
    'score-1.0-1.APK',
  ])
    // prettier-ignore
    put(name, 'no')
  expect(await app.look()).toBeNull()
  put('score-1.0-3.apk', '')
  expect(await app.look()).toBeNull()
  mkdirSync(join(folder, 'score-1.0-4.apk'))
  expect(await app.look()).toBeNull()
  symlinkSync(join(path, 'secret'), join(folder, 'score-1.0-5.apk'))
  expect([await app.look(), await app.take()]).toEqual([null, null])
  writeFileSync(join(folder, 'score-1.0-6.apk'), Buffer.alloc(25 * 1024 * 1024 + 1))
  expect(await app.look()).toBeNull()
})

test('a file that was written anew is read anew', async () => {
  const { folder, put, app } = home()
  put('score-1.0-1.apk', 'old')
  expect((await app.look())!.sha256).toBe(hash('old'))
  put('score-1.0-1.apk', 'new')
  utimesSync(join(folder, 'score-1.0-1.apk'), 5, 5)
  expect((await app.look())!.sha256).toBe(hash('new'))
})

test('a linked phone hears of it and gets those bytes, also when its own app is too old for the rest', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const hello = async () => AppHelloSchema.parse(await phone.good('GET', '/hello'))
  expect((await hello()).newest).toBeNull()
  expect((await phone.ask('GET', '/update')).status).toBe(404)
  const folder = join(score.home, 'android-app')
  mkdirSync(folder)
  writeFileSync(join(folder, 'score-0.2.0-2.apk'), 'the app')
  expect((await hello()).newest).toEqual({ build: 2, version: '0.2.0', size: 7, sha256: hash('the app') }) // prettier-ignore
  const old = { 'x-score-app': '0' }
  expect((await phone.ask('GET', '/chats', undefined, old)).status).toBe(426)
  const { status, bytes, headers } = await phone.ask('GET', '/update', undefined, old)
  expect([status, bytes.toString(), headers['content-type']]).toEqual([200, 'the app', 'application/octet-stream']) // prettier-ignore
  phone.leave()
}, 30_000)
