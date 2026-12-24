import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { migrate } from '../../src/db/migrate.ts'
import { insertRow, migrationDir, open, takesRow } from '../db-helpers.ts'

// RT.U5-2 a: what the database itself holds to, whatever the code does.

const AT = '2026-12-25T08:00:00.000Z'
const ID = 'a'.repeat(22)
const rows = (user: number) => ({
  telegram_inbox: { user_id: user, telegram_id: 1, what: '{}', sent_at: AT, arrived_at: AT },
  telegram_asked: { message_id: 'm', telegram_id: 1, room_id: 'r', at: AT },
  telegram_outbox: { origin: 'o', kind: 'text', body: '{}', created_at: AT },
  telegram_buttons: {
    ...{ id: ID, user_id: user, kind: 'approval', about: 'a', choice: 'once' },
    ...{ digest: 'd', created_at: AT, ends_at: AT },
  },
})
const TABLES = Object.keys(rows(1)) as (keyof ReturnType<typeof rows>)[]
function bot(linked: number | null): DatabaseSync {
  const db = open()
  migrate(db, migrationDir)
  // One file for all of a test: a new bot takes all of the old one away.
  db.sqlite.exec('DELETE FROM telegram_bot')
  insertRow(db.sqlite, 'telegram_bot', {
    ...{ one: 1, key_sealed: 'x', bot_id: 1, username: 'b', name: 'B', send_since: AT },
    ...{ user_id: linked, user_name: linked && 'Sam', linked_at: linked && AT },
  })
  return db.sqlite
}
const count = (sqlite: DatabaseSync) =>
  TABLES.map((table) => sqlite.prepare(`SELECT 1 FROM ${table}`).all().length)

test('without a linked person nothing gets in, and for another one neither', () => {
  const put = (sqlite: DatabaseSync, table: (typeof TABLES)[number], user: number) => () =>
    insertRow(sqlite, table, rows(user)[table])
  const nobody = bot(null)
  for (const table of TABLES) expect(put(nobody, table, 7), table).toThrow(/linked/)
  const linked = bot(7)
  for (const table of ['telegram_inbox', 'telegram_buttons'] as const)
    expect(put(linked, table, 8), table).toThrow(/the linked person/)
  for (const table of TABLES) expect(takesRow(linked, table, rows(7)[table]), table).toBe(true)
})

test('another person, nobody, or no bot: nothing of the one before is left', () => {
  for (const change of [
    'UPDATE telegram_bot SET user_id = 8',
    'UPDATE telegram_bot SET user_id = NULL, user_name = NULL, linked_at = NULL',
    'DELETE FROM telegram_bot',
  ]) {
    const sqlite = bot(7)
    for (const table of TABLES) insertRow(sqlite, table, rows(7)[table])
    expect(count(sqlite)).toEqual([1, 1, 1, 1])
    sqlite.exec(change)
    expect(count(sqlite), change).toEqual([0, 0, 0, 0])
  }
})

test('a button is used once, and an approval has a digest and one of two answers', () => {
  const sqlite = bot(7)
  const button = rows(7).telegram_buttons
  for (const wrong of [{ digest: null }, { choice: 'always' }, { choice: 'session' }])
    expect(takesRow(sqlite, 'telegram_buttons', { ...button, ...wrong })).toBe(false)
  insertRow(sqlite, 'telegram_buttons', button)
  const use = () => sqlite.prepare('UPDATE telegram_buttons SET used_at = ?').run(AT)
  use()
  expect(use).toThrow('this button was used')
})
