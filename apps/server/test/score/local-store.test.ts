import { expect, test } from 'vitest'
import { createLocalStore } from '../../src/runtimes/score/sandbox/local-store.ts'
import { createSandboxStore } from '../../src/runtimes/score/sandbox/sandbox-store.ts'
import { migrated, NOW, storeRun } from '../engines/engines-helpers.ts'

test('a local row holds the process, its start and the boot, until it is gone', () => {
  const db = migrated()
  storeRun(db, 'run-1', 'builder', 'score')
  let boot: string | null = 'boot-1'
  const store = createLocalStore(
    db,
    () => Date.parse(NOW),
    () => boot,
  )
  const row = {
    id: 'a',
    runId: 'run-1',
    agentId: 'builder',
    process: { pid: 7, startTime: '99' },
  }
  store.made(row)
  expect(store.open()).toEqual([{ ...row, bootId: 'boot-1' }])
  expect(createSandboxStore(db, () => 0).openAgents()).toEqual(new Set(['builder']))
  expect(() => store.made({ ...row, id: 'b', runId: 'nowhere' })).toThrow()
  boot = null
  expect(() => store.made({ ...row, id: 'c' })).toThrow()
  store.gone('a')
  expect(store.open()).toEqual([])
})
