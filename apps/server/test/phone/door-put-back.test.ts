import type { Devices } from '@score/contract'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { newHome, PASSWORD, start, stop } from '../score/join-helpers.ts'
import { devicesOf, linkPhone, ROOT, withDoor } from './door-helpers.ts'
import { MadeUpPhone } from './made-up-phone.ts'

// A phone that the person removed doesn't come back with a backup, and a copy of Score's folder lets nobody in (review of A0).

const RESTORE = join(import.meta.dirname, '../../../../scripts/restore.mjs')
const journalOf = (home: string) => join(home, '..', 'journal')

test('an older copy of the folder in the same place: shut, no phones, said until the person opens it', async () => {
  const { score } = await withDoor()
  const [gone, kept] = [await linkPhone(score, new MadeUpPhone('Gone')), await linkPhone(score, new MadeUpPhone('Kept'))] // prettier-ignore
  await stop(score)
  const backup = join(score.home, '..', 'backup')
  cpSync(score.home, backup, { recursive: true })
  const later = await start(score.home)
  await expect.poll(async () => (await devicesOf(later)).door.open).toBe(true)
  expect((await devicesOf(later)).door.putBack).toBe(false)
  await later.api('DELETE', `${ROOT}/phones/${gone.id}`)
  await stop(later)

  rmSync(score.home, { recursive: true })
  cpSync(backup, score.home, { recursive: true })
  const back = await start(score.home)
  await back.server.app.phoneDoor!.start()
  expect(await devicesOf(back)).toMatchObject({
    door: { on: false, open: false, putBack: true },
    phones: [],
  })
  // Still said after another start, and settled when the person opens the door.
  await stop(back)
  const again = await start(score.home)
  expect((await devicesOf(again)).door).toMatchObject({ on: false, putBack: true })
  const { door } = await again.api<Devices>('PUT', `${ROOT}/door`, { on: true, password: PASSWORD })
  expect(door).toMatchObject({ open: true, putBack: false })
  for (const phone of [gone, kept]) await expect(phone.ask('GET', '/hello')).rejects.toThrow()
  const anew = await linkPhone(again, new MadeUpPhone('Anew'))
  expect((await anew.ask('GET', '/hello')).status).toBe(200)
}, 60_000)

test('a copy in another place, whatever journal it has, is shut and has no phones', async () => {
  const { score } = await withDoor()
  await linkPhone(score)
  await stop(score)
  const copy = newHome()
  mkdirSync(join(copy, '..'), { recursive: true })
  cpSync(score.home, copy, { recursive: true })
  const there = await start(copy)
  await there.server.app.phoneDoor!.start()
  expect(await devicesOf(there)).toMatchObject({ door: { on: false, open: false, putBack: true }, phones: [] }) // prettier-ignore
  await stop(there)
  // The first one has lost nothing by it.
  const first = await start(score.home)
  await expect.poll(async () => (await devicesOf(first)).door.open).toBe(true)
  expect((await devicesOf(first)).phones).toHaveLength(1)
}, 60_000)

test('`score restore` takes the mark away, so also a backup from a moment ago lets nobody in', async () => {
  const { score } = await withDoor()
  await linkPhone(score)
  await stop(score)
  const backup = join(score.home, '..', 'backup')
  cpSync(score.home, backup, { recursive: true })
  const said = execFileSync(process.execPath, [RESTORE, backup], {
    env: { ...process.env, SCORE_HOME: score.home, SCORE_JOURNAL_DIR: journalOf(score.home) },
    encoding: 'utf8',
  })
  expect(said).toContain('all of them are removed')
  const back = await start(score.home)
  expect(await devicesOf(back)).toMatchObject({ door: { on: false, putBack: true }, phones: [] })
}, 60_000)

test('when the mark can’t be written the phone is removed all the same, and the next start lets nobody in', async () => {
  const { score } = await withDoor()
  const [gone, kept] = [await linkPhone(score, new MadeUpPhone('Gone')), await linkPhone(score, new MadeUpPhone('Kept'))] // prettier-ignore
  const journal = journalOf(score.home)
  const [file] = readdirSync(journal).filter((name) => name.startsWith('phone-door-'))
  mkdirSync(join(journal, `${file!}.tmp`))
  await score.api('DELETE', `${ROOT}/phones/${gone.id}`)
  await expect(gone.ask('GET', '/hello')).rejects.toThrow()
  expect((await kept.ask('GET', '/hello')).status).toBe(200)
  expect(score.log.join('\n')).toContain('The door for phones failed')
  await stop(score)
  const next = await start(score.home)
  expect(await devicesOf(next)).toMatchObject({ door: { on: false, putBack: true }, phones: [] })
}, 60_000)

test('a home where nobody ever linked a phone says nothing of it', async () => {
  const score = await start()
  await stop(score)
  const copy = newHome()
  mkdirSync(join(copy, '..'), { recursive: true })
  cpSync(score.home, copy, { recursive: true })
  expect((await devicesOf(await start(copy))).door).toMatchObject({ on: false, putBack: false })
})
