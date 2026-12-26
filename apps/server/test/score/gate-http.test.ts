import type { Approval } from '@score/contract'
import { afterEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { requestRunApproval } from '../../src/domain/approval-runs.ts'
import { actionable, readApprovalRow } from '../../src/domain/approval-store.ts'
import { approvalMessage } from '../../src/domain/message-runs.ts'
import { messageFromRow } from '../../src/domain/rooms.ts'
import { enginePort } from '../../src/engines/registry.ts'
import { insertRow } from '../db-helpers.ts'
import { AT, engineSuite, rows, turnFor } from './engine-helpers.ts'
import { DANGEROUS, gateOn, openRun, tick } from './gate-helpers.ts'
import { scoreTeam } from '../helpers/score-team.ts'

// The card is answered through today's route while Hermes can do nothing: `score-runs` and `gateway-approvals` are off.

engineSuite()
const open: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of open.splice(0)) await close()
})

async function server() {
  const world = gateOn()
  world.clock.time = Date.now()
  const fake = scoreTeam({ db: world.db, ingest: world.ingest }).port
  const status = fake.status()
  const off = ['score-runs', 'gateway-approvals']
  fake.status = () => ({
    ...status,
    compatibility: { ...status.compatibility, disabled: off },
  })
  const app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    port: enginePort({ port: fake, db: world.db }),
    db: world.db,
    ingest: world.ingest,
    outbox: world.outbox,
  })
  open.push(async () => {
    await app.close()
    await fake.stop()
  })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const headers = { 'x-score-client': 'web', cookie }
  const decide = (id: string, choice: string) =>
    app.inject({
      method: 'POST',
      url: `/api/approvals/${id}/decision`,
      headers,
      payload: { choice },
    })
  const list = async () =>
    (await app.inject({ method: 'GET', url: '/api/approvals', headers })).json<{
      items: Approval[]
    }>().items
  return { world, decide, list }
}

test('R3-7c: with Hermes incompatible a Score approval is shown and answered, and a Hermes one is not', async () => {
  const { world, decide, list } = await server()
  const asked = world.shell(openRun(world.db, 'r'), DANGEROUS)
  await tick()
  world.db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, started_at, updated_at) VALUES ('h', 'lead', 'score', 'running', ?, ?)`,
    )
    .run(AT, AT)
  await world.ingest.submit({
    source: 'test',
    identity: 'hermes',
    apply: ({ sqlite, now }) =>
      requestRunApproval(
        sqlite,
        {
          ...{ id: 'hermes', profile: 'lead', runId: 'h', requestId: 'q', command: 'x' },
          ...{ description: 'x', choices: ['once', 'deny'] },
        },
        now,
      ),
  })
  const items = await list()
  const own = items.find((item) => item.origin === 'score-agent')!
  expect(own).toMatchObject({ actionable: true, choices: ['once', 'session', 'deny'] })
  expect(items.find((item) => item.id === 'hermes')).toMatchObject({ actionable: false })
  expect((await decide('hermes', 'once')).statusCode).toBe(403)
  expect((await decide(own.id, 'always')).statusCode).toBe(400)
  expect((await decide(own.id, 'once')).statusCode).toBe(202)
  expect((await decide(own.id, 'deny')).statusCode).toBe(409)
  await world.outbox.runOnce()
  expect(await asked).toMatchObject({ do: 'run' })
  expect(rows(world.db, 'SELECT route FROM approval_deliveries')).toEqual([{ route: 'port' }])
  expect(await list()).toMatchObject([{ id: 'hermes' }])
})

test('the card of a Score agent’s call shows in the chat its turn came from, once', async () => {
  const world = gateOn()
  const { db } = world
  const { turnId } = turnFor(db)
  const run = openRun(db, 'r')
  db.sqlite
    .prepare("UPDATE message_runs SET run_id = 'r', state = 'active' WHERE turn_id = ?")
    .run(turnId)
  void world.shell(run, DANGEROUS)
  // No chat message asked for this one, so there is none to answer below.
  void world.shell(openRun(db, 'q', 'lead'), DANGEROUS)
  await tick()
  const id = String(world.cards().find((card) => card['run_id'] === 'r')!['id'])
  const inChat = () =>
    db.sqlite
      .prepare("SELECT * FROM messages WHERE id LIKE 'approval:%'")
      .all()
      .map((row) => messageFromRow(row))
  expect(inChat()).toMatchObject([
    {
      id: `approval:${id}`,
      roomId: 'direct-builder',
      author: { kind: 'agent', agentId: 'builder' },
      parts: [{ kind: 'approval', approvalId: id }],
      refs: [{ kind: 'run', runId: 'r' }],
    },
  ])
  expect(rows(db, "SELECT type FROM events WHERE type = 'message.created'")).toHaveLength(1)
  db.tx((sqlite) => approvalMessage(sqlite, id, AT))
  expect(inChat()).toHaveLength(1)
})

test('a Hermes run can’t take over the row of a Score agent’s request', async () => {
  const { world } = await server()
  void world.shell(openRun(world.db, 'r'), DANGEROUS)
  await tick()
  const before = world.cards()
  await world.ingest.submit({
    source: 'test',
    identity: 'takeover',
    apply: ({ sqlite, now }) =>
      requestRunApproval(
        sqlite,
        {
          ...{ profile: 'builder', runId: 'r', requestId: 'r:1:1', command: 'other' },
          ...{ description: 'x', choices: ['once', 'always', 'deny'] },
        },
        now,
      ),
  })
  expect(world.cards()).toEqual(before)
})

test('only the agent’s own open Score run makes the card answerable, never a producer', async () => {
  const world = gateOn()
  const { sqlite } = world.db
  void world.shell(openRun(world.db, 'r'), DANGEROUS)
  await tick()
  const id = String(world.cards()[0]!['id'])
  const can = () => actionable(sqlite, readApprovalRow(sqlite, id)!, { now: world.clock.now() })
  expect(can()).toBe(true)
  // A producer that takes gateway approvals and was seen just now.
  const seen = new Date(world.clock.now()).toISOString()
  insertRow(sqlite, 'producers', {
    ...{ id: 'p', profile: 'builder', incarnation: 'p', pid: 1, isolation: 'host' },
    ...{ plugin_version: '1', private_apis: '{}', token_hash: 'x', token_expires_at: 1 },
    ...{ created_at: seen, last_seen_at: seen, gateway_approvals: 1 },
  })
  sqlite.exec("UPDATE approvals SET producer_id = 'p'")
  for (const [change, back] of [
    ["status = 'completed'", "status = 'running'"],
    ["runtime = 'codex'", "runtime = 'score'"],
    ["profile = 'lead'", "profile = 'builder'"],
  ]) {
    sqlite.exec(`UPDATE runs SET ${change}`)
    expect(can(), change).toBe(false)
    sqlite.exec(`UPDATE runs SET ${back}`)
  }
  expect(can()).toBe(true)
})

test('a row of target kind `kanban_grant`, which the database allows, can be read', async () => {
  const { world, list } = await server()
  insertRow(world.db.sqlite, 'approvals', {
    ...{ id: 'k', origin: 'kanban', stage: 'human', target_kind: 'kanban_grant', profile: 'lead' },
    ...{ session_key: 's', surface: 'kanban', command: 'x', description: 'x', pattern_keys: '[]' },
    ...{ choices: '["once","deny"]', phase: 'human_pending', status: 'pending' },
    ...{ created_at: AT, updated_at: AT },
  })
  expect(await list()).toMatchObject([{ id: 'k', actionable: false }])
})
