import { afterEach, expect, test } from 'vitest'
import { FIRST_PHONE_SETTINGS } from '@score/contract'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { addPhone, doorOf, idOfKey, keepSent, removePhone, sentBefore } from '../../src/phone/store.ts' // prettier-ignore
import { keyHash, spkiOf } from '../../src/phone/keys.ts'
import { chainTo, insertRow } from '../db-helpers.ts'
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
test('migration 0162 on a full database: every line and step stays, a step knows its screen, and it is done in seconds', () => {
  dir = mkdtempSync(join(tmpdir(), 'score-phones-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, chainTo('phone_screens', 'before'))
  const { sqlite } = db
  const [STEPS, ACTS] = [60_000, 500]
  const shop = 'https://shop.example/'
  db.tx(() => {
    for (const run of ['one', 'two'])
      insertRow(sqlite, 'runs', { id: run, profile: 'builder', origin: 'score', status: 'completed', started_at: at, updated_at: at }) // prettier-ignore
    const step = sqlite.prepare('INSERT INTO watch_frames (agent_id, seq, at, run_id, surface, payload, caption, call_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)') // prettier-ignore
    const tool = sqlite.prepare("INSERT INTO tool_calls (run_id, seq, tool, preview, status, started_at, call_id) VALUES (?, ?, ?, '', 'ok', ?, ?)") // prettier-ignore
    for (let n = 1; n <= STEPS; n++) {
      const [run, way] = [n % 2 ? 'one' : 'two', n % 5]
      const payload = way === 0 ? { cwd: '', command: 'ls', output: 'x'.repeat(200), status: 'ok' } : { url: shop, title: null, imageUrl: null, ...(way === 1 ? { shared: true } : {}) } // prettier-ignore
      // Hermes has no key of this kind, and some steps have no run.
      const key = way === 4 ? null : `${run}:c${n}`
      step.run('builder', n, at, way === 4 ? null : run, way === 0 ? 'terminal' : 'browser', JSON.stringify(payload), 'A step', key) // prettier-ignore
      if (way !== 4) tool.run(run, n, way === 0 ? 'terminal' : way === 2 ? 'web_fetch' : 'browser', at, `c${n}`) // prettier-ignore
    }
    for (let n = 1; n <= ACTS; n++)
      insertRow(sqlite, 'phone_acts', { n, at, phone_id: id, phone_name: 'My phone', act: 'pause', agent_id: 'builder', agent_name: 'Builder', detail: null }) // prettier-ignore
  })
  const steps = () => sqlite.prepare('SELECT seq, at, run_id, surface, payload, caption, call_key FROM watch_frames ORDER BY seq').all() // prettier-ignore
  const acts = () => sqlite.prepare('SELECT * FROM phone_acts ORDER BY n').all()
  const before = [steps(), acts()]
  const from = performance.now()
  migrate(db, chainTo('phone_screens', 'with'))
  expect(performance.now() - from).toBeLessThan(20_000)
  expect([steps(), acts()]).toEqual(before)
  const marked = sqlite.prepare('SELECT seq % 5 AS way, screen, count(*) AS n FROM watch_frames GROUP BY 1, 2 ORDER BY 1').all() // prettier-ignore
  expect(marked.map(({ way, screen, n }) => [way, screen, n])).toEqual(
    [null, 'shared', null, 'own', 'own'].map((screen, way) => [way, screen, STEPS / 5]),
  )
}, 60_000)

test('migration 0163 keeps every line of what phones did, and lets in what they do to notes, never what was forgotten', () => {
  dir = mkdtempSync(join(tmpdir(), 'score-phones-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, chainTo('phone_notes', 'before'))
  const { sqlite } = db
  const by = { at, phone_id: id, phone_name: 'My phone' }
  const agent = { agent_id: 'builder', agent_name: 'Builder' }
  const nobody = { agent_id: null, agent_name: null }
  const note = { ...by, ...nobody, act: 'note_move', detail: 'Plan.md' }
  insertRow(sqlite, 'phone_acts', { n: 7, ...by, ...agent, act: 'stop', detail: null })
  insertRow(sqlite, 'phone_acts', { n: 9, ...by, ...nobody, act: 'pause_all', detail: null })
  const all = () => sqlite.prepare('SELECT * FROM phone_acts ORDER BY n').all()
  const before = all()
  expect(() => insertRow(sqlite, 'phone_acts', note)).toThrow(/CHECK/)
  migrate(db, chainTo('phone_notes', 'with'))
  expect(all()).toEqual(before)
  insertRow(sqlite, 'phone_acts', note)
  insertRow(sqlite, 'phone_acts', { ...by, ...agent, act: 'fact_forget', detail: null })
  for (const wrong of [
    { ...note, detail: null },
    { ...note, ...agent },
    { ...note, act: 'note_share' },
    { ...by, ...agent, act: 'fact_forget', detail: 'What it said' },
    { ...by, ...nobody, act: 'fact_correct', detail: null },
  ])
    expect(() => insertRow(sqlite, 'phone_acts', wrong)).toThrow(/CHECK/)
  expect(() => sqlite.exec("UPDATE phone_acts SET detail = 'other'")).toThrow(/stays as it was/)
})

test('migration 0162 keeps every line of what phones did, and lets in a Stop with or without a name', () => {
  dir = mkdtempSync(join(tmpdir(), 'score-phones-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, chainTo('phone_screens', 'before'))
  const { sqlite } = db
  const act = {
    at,
    phone_id: id,
    phone_name: 'My phone',
    agent_id: 'builder',
    agent_name: 'Builder',
  }
  const lines = [
    { n: 7, ...act, act: 'pause', detail: null },
    { n: 9, ...act, act: 'model', detail: 'from large to small' },
    { n: 12, ...act, act: 'pause_all', agent_id: null, agent_name: null, detail: null },
  ]
  for (const line of lines) insertRow(sqlite, 'phone_acts', line)
  const all = () => sqlite.prepare('SELECT * FROM phone_acts ORDER BY n').all()
  const before = all()
  expect(() => insertRow(sqlite, 'phone_acts', { ...act, act: 'stop', detail: null })).toThrow(
    /CHECK/,
  )
  migrate(db, chainTo('phone_screens', 'with'))
  expect(all()).toEqual(before)
  insertRow(sqlite, 'phone_acts', { ...act, act: 'stop', detail: null })
  insertRow(sqlite, 'phone_acts', { ...act, act: 'stop', detail: 'Compare three offers' })
  expect(
    all()
      .slice(3)
      .map((row) => row['n']),
  ).toEqual([13, 14])
  for (const wrong of [
    { ...act, act: 'pause', detail: 'why' },
    { ...act, act: 'model', detail: null },
    { ...act, act: 'stop', agent_id: null, agent_name: null, detail: null },
    { ...act, act: 'delete', detail: null },
  ])
    expect(() => insertRow(sqlite, 'phone_acts', wrong)).toThrow(/CHECK/)
  expect(() => sqlite.exec("UPDATE phone_acts SET phone_name = 'x'")).toThrow(/stays as it was/)
})
