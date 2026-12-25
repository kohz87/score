import { afterEach, expect, test } from 'vitest'
import { FIRST_PHONE_SETTINGS } from '@score/contract'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { addPhone, doorOf, idOfKey, keepSent, removePhone, sentBefore } from '../../src/phone/store.ts' // prettier-ignore
import { keyHash, spkiOf } from '../../src/phone/keys.ts'
import { newKey } from './made-up-phone.ts'

// Migration 0160: what the database itself doesn't allow, whoever writes.

const at = '2026-12-25T10:00:00.000Z'
const id = '5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77'
let dir: string
let db: ScoreDb
function open() {
  dir = mkdtempSync(join(tmpdir(), 'score-phones-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  return db.sqlite
}
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('a home that never heard of the door has it shut, and it can’t be on without a key of its own', () => {
  const sqlite = open()
  expect(doorOf(sqlite)).toEqual({
    on: false,
    port: 8797,
    outside: null,
    identity: null,
    putBack: false,
  })
  expect(() => sqlite.exec('UPDATE phone_door SET is_on = 1')).toThrow(/CHECK/)
  expect(() => sqlite.exec("UPDATE phone_door SET certificate = 'a'")).toThrow(/CHECK/)
  expect(() => sqlite.exec('UPDATE phone_door SET port = 443')).toThrow(/CHECK/)
  expect(() => sqlite.exec('UPDATE phone_door SET put_back = 2')).toThrow(/CHECK/)
  expect(() => sqlite.exec('INSERT INTO phone_door (one) VALUES (2)')).toThrow(/CHECK/)
})

test('a linked phone keeps its keys, its second key is another one, and all of it goes with it', () => {
  const sqlite = open()
  const [key, approvalKey] = [newKey(), newKey()].map((one) => spkiOf(one.publicKey)!)
  const phone = { id, name: 'My phone', key: key!, approvalKey: approvalKey! }
  expect(() => addPhone(sqlite, { ...phone, approvalKey: phone.key }, at)).toThrow(/CHECK/)
  addPhone(sqlite, phone, at)
  expect(idOfKey(sqlite, phone.key)).toBe(id)
  expect(idOfKey(sqlite, phone.approvalKey)).toBeNull()
  for (const column of ['public_key', 'approval_key', 'key_hash', 'id', 'linked_at'])
    expect(() => sqlite.exec(`UPDATE phones SET ${column} = ${column}`), column).toThrow(/keeps its keys/) // prettier-ignore
  const sent = { phoneId: id, key: 'a-key-of-the-phone', bodyHash: 'a'.repeat(64), made: 'm1' }
  keepSent(sqlite, sent, at)
  expect(() => keepSent(sqlite, sent, at)).toThrow(/UNIQUE/)
  expect(sentBefore(sqlite, id, sent.key, sent.bodyHash)).toBe('m1')
  expect(removePhone(sqlite, id)).toBe(true)
  expect(sqlite.prepare('SELECT count(*) AS n FROM phone_sends').get()!['n']).toBe(0)
  expect(FIRST_PHONE_SETTINGS.hideDetails).toBe(true)
})

test('a key is known by all of its bytes, not by its hash alone', () => {
  const sqlite = open()
  const [mine, other] = [newKey().spki, newKey().spki]
  sqlite
    .prepare(
      'INSERT INTO phones (id, name, key_hash, public_key, linked_at, settings) VALUES (?, ?, ?, ?, ?, ?)',
    ) // prettier-ignore
    .run(id, 'My phone', keyHash(other), mine, at, JSON.stringify(FIRST_PHONE_SETTINGS))
  expect(idOfKey(sqlite, other)).toBeNull()
})
