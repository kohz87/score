import { afterEach, expect, test } from 'vitest'
import type { RootPolicy } from '../../src/workspace/policy.ts'
import { workerHarness, type WorkerHarness } from '../helpers/worker-harness.ts'

let h: WorkerHarness | undefined
afterEach(() => h?.close())

// RT.R1b lengthened the forbidden list: a job already approved must not be held for it.
test('the approved policy id of a worker ignores the added folders and follows the old list', async () => {
  h = await workerHarness()
  h.addAgent('coder', 'claude-code') // Its policy carries the deny list; Codex's has none.
  const { policy } = (h.coding as unknown as { deps: { policy: RootPolicy } }).deps
  const id = async () => (await h!.coding.workerFacts().report('coder')).policyId
  const added = policy.alsoForbidden!
  expect(added.length).toBeGreaterThan(0)
  const before = await id()
  expect(before).toEqual(expect.any(String))
  policy.alsoForbidden = []
  expect(await id()).toBe(before)
  policy.alsoForbidden = added
  policy.forbidden = [...policy.forbidden, '/srv/other']
  expect(await id()).not.toBe(before)
})
