import { AppHelloSchema, AppUpdatesSchema } from '@score/contract'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { madeUpApk } from '../app-updates/made-up-apk.ts'
import { linkPhone, withDoor } from './door-helpers.ts'

// An app that Score fetched itself, at the door for phones and in Settings › Devices (decision 282).

const { key } = vi.hoisted(() => ({ key: { print: '' } }))
vi.mock('../../src/domain/app-updates/key.ts', async () => {
  const { newKey } = await import('../app-updates/made-up-apk.ts')
  Object.assign(key, newKey())
  return { APP_KEY: key.print }
})

const PAGE = '/api/settings/devices/app'

test('only a phone that runs an app of the same key hears of it and gets it', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const apk = madeUpApk(key as never)
  const folder = join(score.home, 'android-app-github')
  mkdirSync(folder)
  writeFileSync(join(folder, 'score-0.9.21-21.apk'), apk)
  const ask = (path: string, signer?: string) =>
    phone.ask('GET', path, undefined, signer === undefined ? {} : { 'x-score-app-key': signer })
  const newest = async (signer?: string) =>
    AppHelloSchema.parse((await ask('/hello', signer)).json).newest

  expect(await newest(key.print)).toMatchObject({ build: 21, version: '0.9.21', size: apk.length })
  const got = await ask('/update', key.print)
  expect([got.status, got.bytes.equals(apk)]).toEqual([200, true])
  // The installed 0.4.0 says nothing of its key, and the trial app another one.
  for (const signer of [undefined, 'ab'.repeat(32), 'x']) {
    expect(await newest(signer)).toBeNull()
    expect((await ask('/update', signer)).status).toBe(404)
  }
  phone.leave()
}, 30_000)

test('the page: what is there, the switch, and no look in fake mode', async () => {
  const { score } = await withDoor()
  const status = async () => AppUpdatesSchema.parse(await score.api('GET', PAGE))
  expect(await status()).toEqual({ on: true, setUp: true, checkedAt: null, ready: null, held: null, lastProblem: null }) // prettier-ignore
  expect(await score.api('PUT', PAGE, { on: false })).toEqual(await status())
  expect((await status()).on).toBe(false)
  expect((await score.request('PUT', PAGE, { on: 'no' })).statusCode).toBe(400)
  expect((await score.request('POST', `${PAGE}/check`)).statusCode).toBe(409)
  // Like all of Devices, only for a paired browser.
  for (const method of ['GET', 'PUT'] as const) {
    const stranger = await score.server.app.inject({ method, url: PAGE, headers: { 'x-score-client': 'web' }, ...(method === 'PUT' ? { payload: { on: true } } : {}) }) // prettier-ignore
    expect(stranger.statusCode, method).toBe(401)
  }
}, 30_000)
