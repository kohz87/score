import fc from 'fast-check'
import { cpSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { decideExchange } from '../src/domain/exchanges/decisions.ts'
import { jobFromRow, jobRow, listExchanges } from '../src/domain/exchanges/store.ts'
import { dir, migrationDir, open } from './db-helpers.ts'

// Decision 197, migration 0121: only a limit a person surely chose stays. The old defaults 8 and 40 become no limit, and so does a
// job's limit above 40: more turns, a step in and the lead's extension raised that column (review of RT.R2, finding 4).

const AT = '2026-12-22T00:00:00.000Z'

test('a job keeps the limits a person chose; 8 and 40 become no limit, a raised 40 too, and so do the exchanges under them', () => {
  const old = join(dir, 'up-to-0120')
  mkdirSync(old)
  for (const name of readdirSync(migrationDir))
    if (name.endsWith('.sql') && name < '0121') cpSync(join(migrationDir, name), join(old, name))
  const db = open()
  const { sqlite } = db
  migrate(db, old)
  sqlite
    .prepare(
      `INSERT INTO rooms (id, name, kind, members, routing, created_at, updated_at)
       VALUES ('room', 'room', 'room', '["lead","builder"]', 'exchanges', ?, ?)`,
    )
    .run(AT, AT)
  for (const id of ['lead', 'builder'])
    sqlite
      .prepare(
        "INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES (?, ?, 'ready')",
      )
      .run(id, crypto.randomUUID())
  const rows = fc.sample(
    fc.record({
      exchange: fc.oneof(fc.constant(8), fc.integer({ min: 1, max: 100 })),
      total: fc.oneof(
        fc.constant(40),
        fc.integer({ min: 1, max: 60 }),
        fc.integer({ min: 1, max: 1000 }),
      ),
      helpers: fc.oneof(fc.constant(20), fc.integer({ min: 1, max: 60 })),
      given: fc.nat(20),
      messages: fc.nat(3),
    }),
    60,
  )
  rows.push({ exchange: 8, total: 48, helpers: 30, given: 0, messages: 1 })
  rows.forEach(({ exchange, total, helpers, given, messages }, at) => {
    sqlite
      .prepare(
        `INSERT INTO jobs (id, room_id, title, session_scheme, exchange_budget, job_turn_limit, subagents_max_total,
           created_at, updated_at)
         VALUES (?, 'room', 'Job', 'job', ?, ?, ?, ?, ?)`,
      )
      .run(`job-${at}`, exchange, total, helpers, AT, AT)
    for (let n = 0; n < messages; n++)
      sqlite
        .prepare(
          `INSERT INTO messages (id, room_id, author_kind, "to", parts, refs, streaming, created_at, updated_at, job_id)
           VALUES (?, 'room', 'you', '[]', '[]', '[]', 0, ?, ?, ?)`,
        )
        .run(`m-${at}-${n}`, AT, AT, `job-${at}`)
    sqlite
      .prepare(
        `INSERT INTO exchanges (id, job_id, kind, from_agent_id, to_agent_id, state, budget, turns_used, opened_by_turn_id,
           pause_reason, held, created_at, updated_at)
         VALUES (?, ?, 'review', 'lead', 'builder', 'paused_budget', ?, ?, 't', 'exchange_budget', ?, ?, ?)`,
      )
      .run(
        `x-${at}`,
        `job-${at}`,
        exchange + given,
        exchange + given,
        JSON.stringify({
          agentId: 'builder',
          input: 'Look.',
          parentMessageId: `m-${at}-0`,
          chainId: `m-${at}-0`,
          fromAgentId: 'lead',
          roomId: 'room',
          agents: ['lead', 'builder'],
          exchangeId: `x-${at}`,
          resume: 'live',
        }),
        AT,
        AT,
      )
  })
  migrate(db, migrationDir)
  expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  rows.forEach(({ exchange, total, helpers, given, messages }, at) => {
    // The same for its subagents: only a total below the default 20 pauses a talk.
    expect(
      sqlite
        .prepare('SELECT subagents_total_chosen AS chosen FROM jobs WHERE id = ?')
        .get(`job-${at}`),
    ).toEqual({ chosen: helpers < 20 ? 1 : 0 })
    expect(jobFromRow(sqlite, jobRow(sqlite, `job-${at}`)!)).toMatchObject({
      exchangeBudget: exchange === 8 ? null : exchange,
      jobTurnLimit: total < 40 ? total : null,
      messageCount: messages,
    })
    expect(listExchanges(sqlite, `job-${at}`)).toMatchObject([
      {
        budget: exchange === 8 ? null : exchange + given,
        pause: {
          options:
            exchange === 8 ? ['continue', 'step_in', 'stop'] : ['more_turns', 'step_in', 'stop'],
        },
      },
    ])
  })
  // One that had paused at the old default goes on with one press.
  const last = rows.length - 1
  db.tx((tx) => decideExchange(tx, `x-${last}`, { option: 'continue' }, AT))
  expect(listExchanges(sqlite, `job-${last}`)).toMatchObject([{ state: 'live', pause: null }])
})
