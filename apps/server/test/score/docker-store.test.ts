import { beforeEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import {
  createSandboxStore,
  type DockerSandboxStore,
} from '../../src/runtimes/score/sandbox/sandbox-store.ts'
import { insertRow } from '../db-helpers.ts'
import { migrated, NOW, storeRun } from '../engines/engines-helpers.ts'

let db: ScoreDb
let store: DockerSandboxStore
let time = Date.parse(NOW)
const row = (id: string, runId: string, agentId: string) => ({
  id,
  runId,
  agentId,
  containerId: id.repeat(64),
})
beforeEach(() => {
  db = migrated()
  storeRun(db, 'run-1', 'builder', 'score')
  storeRun(db, 'run-2', 'reviewer', 'score')
  store = createSandboxStore(db, () => time)
})

test('a row is open until it is gone, and it goes once', () => {
  store.made(row('a', 'run-1', 'builder'))
  store.made(row('b', 'run-1', 'builder'))
  store.made(row('c', 'run-2', 'reviewer'))
  expect(store.open()).toEqual([
    row('a', 'run-1', 'builder'),
    row('b', 'run-1', 'builder'),
    row('c', 'run-2', 'reviewer'),
  ])
  store.gone('a')
  expect(store.openAgents()).toEqual(new Set(['builder', 'reviewer']))
  time += 1000
  store.gone('a')
  store.gone('unknown')
  store.gone('b')
  expect(store.openAgents()).toEqual(new Set(['reviewer']))
  expect(
    db.sqlite
      .prepare('SELECT gone_at FROM score_sandboxes ORDER BY id')
      .all()
      .map((r) => r.gone_at),
  ).toEqual([NOW, '2026-12-22T00:00:01.000Z', null])
})

test('a run that doesn’t exist can’t have a sandbox', () => {
  expect(() => store.made(row('a', 'nowhere', 'builder'))).toThrow()
  expect(store.open()).toEqual([])
})

test('a local sandbox blocks its agent, and isn’t Docker’s to remove', () => {
  insertRow(db.sqlite, 'score_sandboxes', {
    id: 'local',
    run_id: 'run-1',
    agent_id: 'builder',
    kind: 'local',
    pid: 1,
    process_start: '1',
    created_at: NOW,
  })
  expect(store.open()).toEqual([])
  expect(store.openAgents()).toEqual(new Set(['builder']))
})
