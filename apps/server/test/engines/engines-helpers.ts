import { CodingRuntimeSchema, type AgentDetail, type Engine } from '@score/contract'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { enginePort, type EnginePort, type ScoreEngine } from '../../src/engines/registry.ts'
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

/** A profile row (RT.R2) with a provider of its own. */
export function storeProfile(
  db: ScoreDb,
  id: string,
  engine: Exclude<Engine, 'hermes'>,
  removed = false,
): void {
  db.sqlite
    .prepare(
      `INSERT OR IGNORE INTO model_providers (id, kind, label, base_url, origin, pricing, created_at, updated_at)
       VALUES ('example', 'openai-compatible', 'Example', 'https://models.example', 'https://models.example', 'none', ?, ?)`,
    )
    .run(NOW, NOW)
  db.sqlite
    .prepare(
      `INSERT INTO agent_profiles (id, name, engine, provider_id, model, created_at, updated_at, removed_at)
       VALUES (?, ?, ?, 'example', 'example-large', ?, ?, ?)`,
    )
    .run(id, id, engine, NOW, NOW, removed ? NOW : null)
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

/** Score's own engine, as a stand-in that writes its calls down. */
export function recordingScore(
  agents: AgentDetail[] = [],
  own: Partial<ScoreEngine> = {},
): { score: ScoreEngine; calls: Call[] } {
  const { port, calls } = recordingPort({ agents, stopRun: 'stopped', deliverDecision: 'applied' })
  const fixed: Partial<ScoreEngine> = { engine: 'score', ...own }
  const score = new Proxy(port as object, {
    get: (target, name) =>
      name in fixed
        ? (Reflect.get(fixed, name) as unknown)
        : (Reflect.get(target, name) as unknown),
  })
  return { score: score as unknown as ScoreEngine, calls }
}

export const registryOver = (
  db: ScoreDb,
  port: HermesPort,
  coding?: CodingRuntime,
  score?: ScoreEngine,
): EnginePort => enginePort({ port, db, coding, score })
