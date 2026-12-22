import { CodingRuntimeSchema, type AgentDetail } from '@score/contract'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { enginePort, type EnginePort } from '../../src/engines/registry.ts'
import { migrate, type ScoreDb } from '../../src/db/index.ts'
import type { HermesPort } from '../../src/hermes/index.ts'
import type { CodingRuntime } from '../../src/runtimes/coding/service.ts'
import { insertCodingAgent, removeCodingAgent } from '../../src/runtimes/coding/store.ts'
import { migrationDir, open } from '../db-helpers.ts'

/** Every engine name any CHECK on a `runtime` column has ever allowed, read from the migrations themselves. */
export function storedRuntimes(): string[] {
  const names = new Set<string>()
  for (const file of readdirSync(migrationDir).filter((name) => name.endsWith('.sql')))
    for (const [, list] of readFileSync(join(migrationDir, file), 'utf8').matchAll(
      /\bCHECK\s*\(\s*"?runtime"?\s+IN\s*\(([^)]*)\)/gi,
    ))
      for (const [, name] of list!.matchAll(/'([^']*)'/g)) names.add(name!)
  return [...names].sort()
}

export const NOW = '2026-12-22T00:00:00.000Z'

export function migrated(): ScoreDb {
  const db = open()
  migrate(db, migrationDir)
  return db
}

export function storeAgent(db: ScoreDb, id: string, runtime: string, removed = false): void {
  insertCodingAgent(db.sqlite, {
    id,
    name: id,
    role: '',
    runtime: CodingRuntimeSchema.parse(runtime),
    workspace: '/tmp',
    permission: 'read-only',
    model: null,
    style: { color: '#19C39A', shape: 'hexagon' },
    createdAt: NOW,
  })
  if (removed) removeCodingAgent(db.sqlite, id, NOW)
}

export function storeRun(db: ScoreDb, id: string, agentId: string, runtime: string): void {
  db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, score_turn_id, status, model, started_at, updated_at, runtime)
       VALUES (?, ?, 'score', ?, 'running', NULL, ?, ?, ?)`,
    )
    .run(id, agentId, `turn-${id}`, NOW, NOW, runtime)
}

export interface Call {
  method: string
  args: unknown[]
}

/** A Hermes port that answers everything and writes down each call. */
export function recordingPort(answers: Record<string, unknown> = {}): {
  port: HermesPort
  calls: Call[]
} {
  const calls: Call[] = []
  const port = new Proxy({} as Record<string, unknown>, {
    get:
      (_, method) =>
      (...args: unknown[]) => {
        calls.push({ method: String(method), args })
        return Promise.resolve(answers[String(method)])
      },
  })
  return { port: port as unknown as HermesPort, calls }
}

/** A coding runtime with only the calls the registry makes; it writes them down too. */
export function recordingCoding(details: AgentDetail[] = []): {
  coding: CodingRuntime
  calls: Call[]
} {
  const { port, calls } = recordingPort({ details, stopRun: 'stopped' })
  const coding = new Proxy(port as object, {
    get: (target, name) =>
      name === 'turnedOffReason' ? () => null : (Reflect.get(target, name) as unknown),
  })
  return { coding: coding as unknown as CodingRuntime, calls }
}

export const registryOver = (db: ScoreDb, port: HermesPort, coding?: CodingRuntime): EnginePort =>
  enginePort({ port, db, coding })
