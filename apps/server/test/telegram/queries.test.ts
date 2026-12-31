import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, expect, test, vi } from 'vitest'
import { migrate } from '../../src/db/migrate.ts'
import { ANSWERS } from '../../src/domain/turn-messages.ts'
import { FINAL, WORKING } from '../../src/telegram/answers.ts'
import { CARDS, DECIDED_CARDS } from '../../src/telegram/cards.ts'
import { FIRST_TURNS } from '../../src/telegram/chains.ts'
import { answerCommand } from '../../src/telegram/commands.ts'
import { botOf } from '../../src/telegram/store.ts'
import { ELSEWHERE } from '../../src/telegram/stop.ts'
import { WAITS } from '../../src/telegram/waiting.ts'
import { migrationDir, open } from '../db-helpers.ts'
import { World } from './world.ts'

// U5-2j: what the bot looks for after every stored change goes from its own few messages to their turns, by an index. Asked by
// the plan, not by the time: with a scan of every turn the server stood still for seconds.

let sqlite: DatabaseSync
let world: World
const TURNS = 10_000
const ASKED = 500
beforeEach(() => {
  const db = open()
  migrate(db, migrationDir)
  world = new World(db)
  sqlite = db.sqlite
  sqlite.prepare('UPDATE telegram_bot SET user_id = 1, user_name = ?, linked_at = ?').run('Sam', world.iso()) // prettier-ignore
})
/** Every twentieth message came from Telegram; every third turn answers two messages. */
function fill(turns = TURNS, asked = ASKED): void {
  const at = world.iso()
  const every = turns / asked
  const message = sqlite.prepare(
    `INSERT INTO messages (id, room_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at, job_id)
     VALUES (?, 'room-1', ?, ?, '[]', '[]', '[]', 0, ?, ?, 'job-1')`,
  )
  const turn = sqlite.prepare(
    `INSERT INTO message_runs (message_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents, state, created_at, job_id)
     VALUES (?, 'room-1', 'helper', ?, 0, ?, ?, '', '[]', 'completed', ?, 'job-1')`,
  )
  sqlite.exec('BEGIN')
  for (let n = 0; n < turns; n += 1) {
    message.run(`m${n}`, 'you', null, at, at)
    message.run(`r${n}`, 'agent', 'helper', at, at)
    turn.run(`r${n}`, `m${n}`, `t${n}`, `m${n}`, at)
    if (n % 3 === 1)
      for (const id of [`m${n}`, `m${n - 1}`])
        sqlite.prepare("INSERT INTO turn_messages (turn_id, message_id, input) VALUES (?, ?, '')").run(`t${n}`, id)
    if (n % every === 0) {
      sqlite.prepare("INSERT INTO telegram_asked VALUES (?, ?, 'room-1', 'job-1', ?)").run(`m${n}`, n, at)
      sqlite.prepare("INSERT INTO telegram_outbox (origin, kind, body, state, sent_at, created_at) VALUES (?, 'text', '{}', 'sent', ?, ?)").run(`answer:r${n}`, at, at)
    }
  } // prettier-ignore
  sqlite.exec('COMMIT')
}
/** Tables that grow for ever. `x` and `f` are the bot's own few rows, taken out before. */
const GROWS =
  'message_runs|messages|turn_messages|approvals|exchanges|score_tasks|runs|jobs|agent_questions|code_asks'
function scansOf(sql: string, ...values: (string | null)[]): string[] {
  const names = new Map<string, string>()
  for (const [, table, alias] of sql.matchAll(
    new RegExp(`\\b(${GROWS})(?:\\s+(?!WHERE|ON|JOIN|CROSS|LEFT|ORDER)(\\w+))?`, 'g'),
  ))
    // prettier-ignore
    names.set(alias ?? table!, table!)
  return sqlite
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...values)
    .map(({ detail }) => String(detail))
    .filter((detail) => {
      const [, name = ''] = /^SCAN (\w+)/.exec(detail) ?? []
      // An index that holds only the rows that are asked for is read as a whole.
      return names.has(name) && !/USING (?:COVERING )?INDEX (?:code_asks_open|exchanges_waiting|score_tasks_(?:told|to_check|to_start))/.test(detail) // prettier-ignore
    })
}

test('no question of the bot reads every turn, message, approval or task', () => {
  for (const isFull of [false, true]) {
    if (isFull) {
      fill()
      sqlite.exec('ANALYZE')
    }
    expect(scansOf(FINAL), 'answers').toEqual([])
    expect(scansOf(WORKING, ''), 'typing').toEqual([])
    expect(scansOf(ELSEWHERE), 'where work goes on').toEqual([])
    expect(scansOf(WAITS, ''), 'what waits').toEqual([])
    expect(scansOf(CARDS), 'cards').toEqual([])
    expect(scansOf(DECIDED_CARDS), 'decided cards').toEqual([])
  }
  // The check itself: the way it was.
  expect(scansOf('SELECT 1 FROM message_runs t WHERE t.input = ?', 'x')).not.toEqual([])
})

test('every other statement of a look goes by an index too', async () => {
  fill(1000, 50)
  const said: string[] = []
  const prepare = sqlite.prepare.bind(sqlite)
  const spy = vi.spyOn(sqlite, 'prepare').mockImplementation((sql) => {
    if (/^\s*(?:SELECT|WITH)/.test(sql)) said.push(sql)
    return prepare(sql)
  })
  await world.service.tend()
  answerCommand(sqlite, botOf(sqlite)!, 'status', world.now)
  spy.mockRestore()
  const all = [...new Set(said)]
  expect(all.length).toBeGreaterThan(8)
  for (const sql of all) {
    const holes = Math.max(new Set(sql.match(/\?\d+/g)).size, (sql.match(/\?(?!\d)/g) ?? []).length)
    expect(scansOf(sql, ...Array.from({ length: holes }, () => null)), sql).toEqual([])
  }
})

test('the two ways to a turn find the same as the one rule for it', () => {
  fill(300, 60)
  const by = (sql: string) => sqlite.prepare(sql).all().map((row) => ({ ...row })) // prettier-ignore
  const first = by(`SELECT chain_id, turn_id FROM (${FIRST_TURNS}) ORDER BY turn_id, chain_id`)
  const rule = by(
    `SELECT DISTINCT r.chain_id, r.turn_id FROM telegram_asked a JOIN message_runs r
       ON r.room_id = a.room_id AND ${ANSWERS('r', 'a.message_id')} ORDER BY r.turn_id, r.chain_id`,
  )
  expect(first).toEqual(rule)
  expect(first.length).toBeGreaterThan(60)
})
