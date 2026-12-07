import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { freeRoomName, insertRoom } from '../../src/domain/rooms.ts'

// 11.12a (20b29310): an agent's first one-to-one never fails on a room already named after the agent (names are unique).
let dir: string
let db: ScoreDb
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-room-names-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

let n = 0
const addRoom = (name: string) =>
  insertRoom(
    db.sqlite,
    { id: `room-${n++}`, name, kind: 'room', leadAgentId: 'lead', members: ['lead'] },
    'now',
  )
const word = fc.stringMatching(/^[a-z][a-z0-9 ]{0,10}$/u)

test('the free name is the base when nothing has it, else a variant nothing has, and a room can then take it', () => {
  fc.assert(
    fc.property(word, fc.integer({ min: 0, max: 4 }), (word0, extra) => {
      // A fresh base per case: the migrations seed rooms, so the table is never emptied.
      const base = `${word0} z${n++}`
      expect(freeRoomName(db.sqlite, base)).toBe(base)
      addRoom(base)
      for (let i = 0; i < extra; i++) addRoom(freeRoomName(db.sqlite, base))
      const name = freeRoomName(db.sqlite, base)
      expect(name).not.toBe(base)
      expect(name.startsWith(base)).toBe(true)
      expect(db.sqlite.prepare('SELECT 1 FROM rooms WHERE name = ?').get(name)).toBeUndefined()
      // The point of the fix: inserting under the returned name never hits the unique-name constraint.
      expect(() => addRoom(name)).not.toThrow()
    }),
    { numRuns: 30 },
  )
})

test('the variants are numbered in order', () => {
  addRoom('builder')
  expect(freeRoomName(db.sqlite, 'builder')).toBe('builder (one to one)')
  addRoom('builder (one to one)')
  expect(freeRoomName(db.sqlite, 'builder')).toBe('builder (one to one 2)')
})
