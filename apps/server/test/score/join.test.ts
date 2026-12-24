import { ENGINE_CAPABILITIES } from '@score/contract'
import net from 'node:net'
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { FOREIGN_HOME_SENTENCE } from '../../src/installation-v2-home.ts'
import { migrateAsScore3 } from '../score3-home-helpers.ts'
import { entriesOf, rows } from './engine-helpers.ts'
import {
  addAgent,
  calls,
  configFor,
  COST,
  FALLBACK,
  MODEL,
  newChat,
  newHome,
  PASSWORD,
  REPLY,
  say,
  settled,
  shown,
  start,
  stop,
  until,
  type Joined,
} from './join-helpers.ts'
import { TEAM_PROVIDER } from '../../src/fake/example-agents.ts'
import { startServer } from '../../src/start-server.ts'

/** All but the one of the example team. */
const providersOf = async ({ api }: Joined) =>
  (await api<{ items: { id: string }[] }>('GET', '/api/model-providers')).items.filter(
    ({ id }) => id !== TEAM_PROVIDER,
  )
const BUSY = 'too busy or is limiting requests'

test('a message to the finished reply: text, tokens, cost, one call, two entries, Reports; and the next turn', async () => {
  const joined = await start()
  const { api, server } = joined
  await addAgent(joined)
  const chat = await newChat(joined)
  const first = await say(joined, chat, 'Hello there')
  expect(await settled(joined, first)).toMatchObject({
    status: 'completed',
    runtime: 'score',
    model: MODEL,
    input_tokens: 120,
    output_tokens: 24,
    cost_kind: 'estimated',
    error: null,
  })
  expect(shown(joined, first)).toBe(REPLY)
  expect(calls(joined, first)).toMatchObject([{ n: 1, outcome: 'ok', input_tokens: 120 }])
  expect(calls(joined, first)[0]!['cost_usd']).toBeCloseTo(COST, 12)
  expect(entriesOf(server.db, first).map(([role]) => role)).toEqual(['user', 'assistant'])
  expect(entriesOf(server.db, first)[1]![1]).toBe(REPLY)

  const second = await say(joined, chat, 'And again')
  await settled(joined, second)
  // What the next request is built from: the first turn once, in order, in the same session.
  const session = rows(
    server.db,
    `SELECT turn_id, role FROM score_entries WHERE session_id =
       (SELECT session_id FROM runs WHERE id = ?) ORDER BY seq`,
    second,
  )
  expect(session.map((entry) => entry['role'])).toEqual(['user', 'assistant', 'user', 'assistant'])
  expect(new Set(session.map((entry) => entry['turn_id'])).size).toBe(2)

  const report = await api<{
    byAgent: { agentId: string; spendUsd: number; runs: number; spendUnknownRuns?: number }[]
  }>('GET', '/api/reports?range=7d')
  const row = report.byAgent.find((entry) => entry.agentId === 'helper')!
  expect([row.runs, row.spendUnknownRuns ?? 0]).toEqual([2, 0])
  expect(row.spendUsd).toBeCloseTo(2 * COST, 12)

  // It is in the team room once its engine has rooms (RT.R3-11).
  const { room } = await api<{ room: { members: string[] } }>('GET', '/api/team-room')
  expect(room.members.includes('helper')).toBe(ENGINE_CAPABILITIES.score.rooms)
}, 60_000)

test('each word of fake mode: cut, no usage, a rate limit, a busy model and its fallback, and Stop', async () => {
  const joined = await start()
  await addAgent(joined)
  await addAgent(joined, 'second', true)
  const chat = await newChat(joined)

  const cut = await say(joined, chat, '[fake:cut] please')
  expect(await settled(joined, cut)).toMatchObject({ status: 'failed', cost_usd: null })
  expect(shown(joined, cut)).toContain('This reply breaks off in the')
  expect(shown(joined, cut)).toContain('The reply was cut off before it ended.')
  // Text was shown, so nothing was asked again.
  expect(calls(joined, cut)).toHaveLength(1)

  const unknown = await say(joined, chat, '[fake:no-usage] please')
  // Never $0.
  expect(await settled(joined, unknown)).toMatchObject({
    status: 'completed',
    cost_kind: 'unknown',
    cost_usd: null,
  })

  const limited = await say(joined, chat, '[fake:rate-limit] please')
  expect(await settled(joined, limited)).toMatchObject({
    status: 'completed',
    cost_kind: 'estimated',
  })
  expect(calls(joined, limited).map((call) => call['outcome'])).toEqual(['rejected', 'ok'])

  const other = await newChat(joined, 'second')
  const [busy, helped] = await Promise.all([
    say(joined, chat, '[fake:busy] please').then(async (id) => ({
      id,
      row: await settled(joined, id),
    })),
    say(joined, other, '[fake:busy] for the second').then(async (id) => ({
      id,
      row: await settled(joined, id),
    })),
  ])
  // Without a fallback the person reads why; it cost nothing.
  expect(busy.row).toMatchObject({ status: 'failed', cost_usd: 0 })
  expect(shown(joined, busy.id)).toContain(BUSY)
  expect(calls(joined, busy.id)).toHaveLength(3)
  expect(helped.row).toMatchObject({ status: 'completed', model: FALLBACK })
  expect(calls(joined, helped.id).map((call) => call['model'])).toEqual([
    MODEL,
    MODEL,
    MODEL,
    FALLBACK,
  ])

  const slow = await say(joined, chat, '[fake:slow] please')
  await until(() => shown(joined, slow).includes('Part 1.'))
  const [reply] = rows(
    joined.server.db,
    'SELECT message_id FROM message_runs WHERE run_id = ?',
    slow,
  )
  await joined.api('POST', `/api/rooms/${chat.roomId}/messages/${reply!['message_id']}/stop`)
  expect(await settled(joined, slow)).toMatchObject({ status: 'cancelled', cost_kind: 'unknown' })
  expect(shown(joined, slow)).toContain('Part 1.')
  expect(shown(joined, slow)).toContain('This run was stopped.')
  expect(entriesOf(joined.server.db, slow)).toHaveLength(2)
}, 90_000)

test('the spending limit of a job: below it, at it, over it, an unknown cost, and an accepted one', async () => {
  const joined = await start()
  const { db } = joined.server
  await addAgent(joined)
  const asked = async (cap: number, before: 'nothing' | 'known' | 'unknown' | 'accepted') => {
    const chat = await newChat(joined)
    if (before !== 'nothing')
      await settled(
        joined,
        await say(joined, chat, before === 'known' ? 'first' : '[fake:no-usage]'),
      )
    db.tx((sqlite) =>
      sqlite
        .prepare('UPDATE jobs SET spend_cap_usd = ?, cost_unknown_accepted_at = ? WHERE id = ?')
        .run(cap, before === 'accepted' ? new Date().toISOString() : null, chat.id),
    )
    const run = await say(joined, chat, 'go on')
    const { status } = await settled(joined, run)
    return { status, calls: calls(joined, run).length, text: shown(joined, run) }
  }
  expect(await asked(1, 'nothing')).toMatchObject({ status: 'completed', calls: 1 })
  expect(await asked(1.5 * COST, 'known')).toMatchObject({ status: 'completed', calls: 1 })
  for (const cap of [COST, COST / 2]) {
    const over = await asked(cap, 'known')
    expect(over).toMatchObject({ status: 'failed', calls: 0 })
    expect(over.text).toContain('This job reached its spending limit')
  }
  const unknown = await asked(1, 'unknown')
  expect(unknown).toMatchObject({ status: 'failed', calls: 0 })
  expect(unknown.text).toContain("isn't known, so I stopped")
  expect(await asked(1, 'accepted')).toMatchObject({ status: 'completed', calls: 1 })
}, 60_000)

test('a start without providers, and one with a provider that has no key: the others work', async () => {
  const joined = await start()
  expect(await providersOf(joined)).toEqual([])
  await joined.api('POST', '/api/model-providers', {
    id: 'keyless',
    kind: 'openai',
    label: 'No key yet',
    baseUrl: 'https://models.example/v1',
    local: false,
    pricing: 'none',
  })
  await stop(joined)
  const again = await start(joined.home)
  expect(await providersOf(again)).toMatchObject([{ id: 'keyless', key: null, keyProblem: null }])
  const room = await again.api<{ id: string }>('POST', '/api/rooms', {
    name: 'work',
    leadAgentId: 'lead',
    members: ['lead'],
  })
  await again.api('POST', `/api/rooms/${room.id}/messages`, { text: 'Hello', to: ['lead'] })
  await until(
    () =>
      rows(
        again.server.db,
        `SELECT 1 AS yes FROM runs r JOIN message_runs m ON m.run_id = r.id
         WHERE m.room_id = ? AND r.runtime = 'score' AND r.status = 'completed'`,
        room.id,
      )[0],
  )
}, 60_000)

test('a sealing.key that can’t be read stops no start: the provider says so, and a repaired file counts', async () => {
  const joined = await start()
  const { api, home } = joined
  await addAgent(joined)
  await api('PUT', '/api/session/security/password', { password: PASSWORD })
  const readers = await api<{ items: { agentId: string }[] }>(
    'GET',
    '/api/model-providers/key-readers',
  )
  const put = {
    key: 'made-up-key-0123456789',
    password: PASSWORD,
    acceptReaders: readers.items.map((reader) => reader.agentId),
  }
  await api('PUT', '/api/model-providers/helper-models/key', put)
  await stop(joined)

  const file = join(home, 'sealing.key')
  const damages = [
    () => writeFileSync(file, 'not a key'),
    () => {
      writeFileSync(file, 'A'.repeat(43))
      chmodSync(file, 0o644)
    },
    () => {
      chmodSync(file, 0o600)
      writeFileSync(file, 'A'.repeat(43))
    },
  ]
  for (const [n, damage] of damages.entries()) {
    damage()
    const damaged = await start(home)
    expect(await providersOf(damaged)).toMatchObject([
      { id: 'helper-models', key: null, keyProblem: 'unreadable' },
    ])
    expect(damaged.log.join('')).not.toContain(put.key)
    // The last one is a good file, only another one: what it sealed is gone, and new secrets can be saved.
    const unreadable = n < 2
    expect(damaged.log.some((line) => line.includes('sealing.key can’t be read'))).toBe(unreadable)
    const trigger = {
      name: 'Calls',
      app: 'custom',
      mapping: { ref: 'id' },
      template: 'Hello',
      reportBack: { mode: 'off' },
    }
    const made = await damaged.request('POST', '/api/triggers', trigger)
    const saved = await damaged.request('PUT', '/api/model-providers/helper-models/key', put)
    expect([made.statusCode, saved.statusCode], made.body).toEqual(
      unreadable ? [503, 503] : [201, 200],
    )
    if (unreadable)
      expect(made.json().error.code + saved.json().error.code).toBe(
        'security_store_unavailable'.repeat(2),
      )
    await stop(damaged)
  }
}, 90_000)

test('a home of Score 3 is refused before anything runs', async () => {
  const home = newHome()
  mkdirSync(home, { recursive: true })
  migrateAsScore3(home)
  await expect(startServer(configFor(home), { logger: false })).rejects.toThrow(
    FOREIGN_HOME_SENTENCE,
  )
  expect(existsSync(join(home, 'sealing.key'))).toBe(false)
  expect(statSync(join(home, 'score.db')).size).toBeGreaterThan(0)
})

test('a whole session in fake mode opens no connection (13 #23)', async () => {
  const tried: unknown[] = []
  const connect = vi.spyOn(net.Socket.prototype, 'connect').mockImplementation((...args) => {
    tried.push(args[0])
    throw new Error('fake mode connected to something')
  })
  try {
    const joined = await start()
    await addAgent(joined)
    const chat = await newChat(joined)
    await settled(joined, await say(joined, chat, 'Hello'))
    const { items } = await joined.api<{ items: unknown[] }>(
      'GET',
      '/api/model-providers/helper-models/models',
    )
    expect(items).toHaveLength(2)
    // Nobody can ask for prices either: the job doesn't exist.
    const check = await joined.request('POST', '/api/settings/prices/check')
    expect([check.statusCode, check.json().error.code]).toEqual([409, 'unsupported'])
    await stop(joined)
  } finally {
    connect.mockRestore()
  }
  expect(tried).toEqual([])
}, 60_000)
