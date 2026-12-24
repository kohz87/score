import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect } from 'vitest'
import { insertCodingAgent } from '../../src/runtimes/coding/store.ts'
import type { DatabaseSync } from 'node:sqlite'
import { writeSwitch } from '../../src/engines/switches.ts'
import { CliLocator, locatorForMode } from '../../src/runtimes/coding/cli.ts'
import { reconcileAgents } from '../../src/domain/agents.ts'
import type { CodingRuntimeDeps } from '../../src/runtimes/coding/service.ts'
import type { UnitBackend } from '../../src/runtimes/coding/unit-backend.ts'
import { FAKE_CLI } from './coding-fixtures.ts'
import { coding, db, ingest, workspace } from './coding-runtime-helpers.ts'

// RT.E1: what proves a program was never started. The recorder writes down its arguments before anything else (the
// version and help probes too, which the fake CLI's own log leaves out) and then behaves as the fake CLI.

export const TURNED_OFF = ['claude-code', 'antigravity'] as const
export const SENTENCE = {
  'claude-code': 'Claude Code is turned off. You can turn it on in Settings › Connections.',
  antigravity: 'Antigravity is turned off. You can turn it on in Settings › Connections.',
} as const

export interface Recorder {
  script: string
  /** One entry per process started: the runtime it was started as, then the CLI's arguments. */
  started(): string[][]
  /** The runtimes that were started, without repeats. */
  runtimes(): string[]
  clear(): void
}

export function recorder(dir: string): Recorder {
  const script = join(dir, 'recorder.mjs')
  const record = join(dir, 'started.jsonl')
  writeFileSync(
    script,
    `#!/usr/bin/env node
import { appendFileSync } from 'node:fs'
appendFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)) + '\\n')
await import(${JSON.stringify(pathToFileURL(FAKE_CLI).href)})
`,
  )
  chmodSync(script, 0o755)
  const started = () =>
    existsSync(record)
      ? readFileSync(record, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as string[])
      : []
  return {
    script,
    started,
    runtimes: () => [...new Set(started().map((args) => args[0]!))].sort(),
    clear: () => writeFileSync(record, ''),
  }
}

/** The locator of a server where both switches are off, in fake mode, with the recorder as the fake CLI. */
export const serverLocator = (record: Recorder): CliLocator =>
  locatorForMode('fake', { ...process.env, SCORE_CODING_FAKE_CLI: record.script })

/** What a person did on such a server (RT.CC-5: they are on until then). */
export function turnBothOff(sqlite: DatabaseSync): void {
  for (const runtime of TURNED_OFF) writeSwitch(sqlite, runtime, { on: false })
}

export const nothingTurnedOff = (record: Recorder) => {
  for (const runtime of TURNED_OFF) expect(record.runtimes()).not.toContain(runtime)
}

/**
 * Agents of the turned-off engines (and Codex) as a 3.x database holds them: straight in, never through the form. A person
 * has turned the two off (RT.CC-5).
 */
export async function seedAgents(): Promise<void> {
  turnBothOff(db.sqlite)
  const rows = [
    ['coder', 'claude-code'],
    ['agy1', 'antigravity'],
    ['dex', 'codex'],
  ] as const
  for (const [id, runtime] of rows)
    insertCodingAgent(db.sqlite, {
      id,
      name: id,
      role: '',
      runtime,
      workspace,
      permission: runtime === 'antigravity' ? 'read-only' : 'workspace-write',
      model: null,
      style: { color: '#19C39A', shape: 'hexagon' },
      createdAt: new Date().toISOString(),
    })
  await reconcileAgents(ingest, await coding.details())
}

export const openRuns = () =>
  db.sqlite.prepare("SELECT id, profile FROM runs WHERE status IN ('queued', 'running')").all() as {
    id: string
    profile: string
  }[]
export const openReplies = () =>
  db.sqlite
    .prepare("SELECT agent_id FROM message_runs WHERE state IN ('pending', 'active')")
    .all() as { agent_id: string }[]

/**
 * Stand-ins named `claude`, `agy` and `codex`, first on PATH: a launch that named a CLI itself, past the locator's fake,
 * is recorded too.
 */
export function trapByName(dir: string, record: Recorder): string {
  const bin = join(dir, 'by-name')
  mkdirSync(bin, { recursive: true })
  for (const [name, runtime] of [
    ['claude', 'claude-code'],
    ['agy', 'antigravity'],
    ['codex', 'codex'],
  ] as const) {
    writeFileSync(
      join(bin, name),
      `#!${process.execPath}
process.argv.splice(2, 0, ${JSON.stringify(runtime)})
import(${JSON.stringify(pathToFileURL(record.script).href)})
`,
    )
    chmodSync(join(bin, name), 0o755)
  }
  return bin
}

/** A preflight as on a host with supervised units: without one it returns before it ever reaches the locator. */
export async function preflightWithUnits(agentId: string) {
  const { deps } = coding as unknown as { deps: CodingRuntimeDeps }
  const before = deps.unit
  deps.unit = { usable: () => true, block: () => null } as unknown as UnitBackend
  try {
    return await coding.workerReport(agentId)
  } finally {
    deps.unit = before
  }
}
