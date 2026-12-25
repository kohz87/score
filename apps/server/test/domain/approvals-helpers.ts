import type { ApprovalChoice } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, vi, type MockInstance } from 'vitest'
import { ApprovalOutbox } from '../../src/domain/approval-outbox.ts'
import { requestRunApproval, respondRunApproval } from '../../src/domain/approvals.ts'
import {
  ApprovalRowSchema,
  approvalView,
  readApprovalRow,
} from '../../src/domain/approval-store.ts'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import type { ServerPort } from '../../src/engines/port.ts'
import { fakePort } from '../../src/fake/port.ts'
import { z } from 'zod'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'

export const initialTime = Date.parse('2026-10-07T12:00:00Z')

/** A server with the ledger. */
export interface ApprovalServer {
  app: FastifyInstance
  db: ScoreDb
  ingest: Ingest
  setNow(value: number): void
  /** Turns off features, as a version of an engine that Score doesn't know. */
  disable(features: string[]): void
  close(): Promise<void>
}

function setup(): ApprovalServer {
  const home = mkdtempSync(join(tmpdir(), 'score-approvals-'))
  const db = openDatabase(join(home, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  let time = initialTime
  let disabled: string[] = []
  const clock = () => time
  const ingest = createIngest(db, { clock })
  const made = fakePort(db, () => null)
  const status = () => {
    const known = made.status()
    return { ...known, compatibility: { ...known.compatibility, disabled } }
  }
  const app = buildApp({
    ...{ config: loadConfig({ SCORE_HOME: home, SCORE_MODE: 'fake' }), logger: false },
    ...{ db, ingest, clock, port: { ...made, status } },
  })
  return {
    ...{ app, db, ingest },
    setNow: (value) => void (time = value),
    disable: (features) => void (disabled = features),
    async close() {
      await app.close()
      await ingest.close()
      db.close()
      rmSync(home, { recursive: true, force: true })
    },
  }
}

export let env: ApprovalServer
export let outbox: ApprovalOutbox
let port: ServerPort
export let now: number
export let cookie: string
export let deliver: MockInstance<typeof port.deliverDecision>

export function installApprovalHarness(serve = setup) {
  beforeEach(async () => {
    env = serve()
    now = initialTime
    port = fakePort(env.db, () => null)
    deliver = vi.spyOn(port, 'deliverDecision').mockResolvedValue('applied')
    outbox = new ApprovalOutbox({ db: env.db, ingest: env.ingest, port, clock: () => now })
    // The app uses its own dormant dispatcher; this instance drives attempts explicitly.
    const token = env.app.pairing.createToken()
    const paired = await env.app.inject({
      method: 'POST',
      url: '/api/session/pair',
      headers: { 'x-score-client': 'web' },
      payload: { token },
    })
    expect(paired.statusCode).toBe(204)
    cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  })
  afterEach(async () => {
    await outbox.stop()
    await env.close()
  })
}

export function advance(milliseconds: number) {
  now += milliseconds
  env.setNow(now)
}

export async function request(
  id: string = randomUUID(),
  overrides: Partial<Parameters<typeof requestRunApproval>[1]> = {},
) {
  const runId = overrides.runId ?? `run-${id}`
  env.db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, credential_generation, status, started_at, updated_at) VALUES (?, 'builder', 'score', 1, 'running', ?, ?) ON CONFLICT DO NOTHING`,
    )
    .run(runId, new Date(now).toISOString(), new Date(now).toISOString())
  await env.ingest.submit({
    source: 'test',
    identity: randomUUID(),
    apply: ({ sqlite, now: at }) =>
      requestRunApproval(
        sqlite,
        {
          id,
          profile: 'builder',
          runId,
          requestId: id,
          command: 'rm -rf demo/dist',
          description: 'Remove old output',
          choices: ['once', 'session', 'always', 'deny'],
          ...overrides,
        },
        at,
      ),
  })
  return rows().find((row) => row.request_id === (overrides.requestId ?? id))!.id
}

export function rows() {
  return z
    .array(ApprovalRowSchema)
    .parse(env.db.sqlite.prepare('SELECT * FROM approvals ORDER BY rowid').all())
}

export function view(id: string) {
  return approvalView(env.db.sqlite, readApprovalRow(env.db.sqlite, id)!, { now })
}

export function decide(
  id: string,
  choice: ApprovalChoice = 'once',
  headers = { cookie, 'x-score-client': 'web' },
) {
  return env.app.inject({
    method: 'POST',
    url: `/api/approvals/${id}/decision`,
    headers,
    payload: { choice, note: 'password=planted-secret' },
  })
}

export async function intent(
  id: string,
  choice: ApprovalChoice = 'once',
  route: 'port' | 'bridge' = 'port',
) {
  const row = readApprovalRow(env.db.sqlite, id)!
  env.db.sqlite
    .prepare(
      `INSERT INTO approval_deliveries (id, approval_id, choice, route, producer_id, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'intent', ?, ?)`,
    )
    .run(
      randomUUID(),
      id,
      choice,
      route,
      route === 'bridge' ? row.producer_id : null,
      new Date(now).toISOString(),
      new Date(now).toISOString(),
    )
}

export async function signalChoice(id: string, choice: ApprovalChoice) {
  const row = readApprovalRow(env.db.sqlite, id)!
  await env.ingest.submit({
    source: 'test',
    identity: randomUUID(),
    apply: ({ sqlite, now: at }) =>
      respondRunApproval(sqlite, row.profile, row.run_id!, row.request_id!, choice, at),
  })
}
