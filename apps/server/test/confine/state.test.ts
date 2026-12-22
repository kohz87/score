import { expect, test } from 'vitest'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import type { ProbeDeps, ProbeResult } from '../../src/runtimes/confine/probe.ts'
import { confinementState, testConfinement } from '../../src/runtimes/confine/state.ts'

const facts = (change: Partial<{ file: boolean; uid: number; mode: number }> = {}) => {
  const { file = true, uid = 0, mode = 0o100755 } = change
  return { isFile: () => file, uid, mode }
}

test('only a program that root alone can change is taken as bwrap', () => {
  const at = (found: Record<string, ReturnType<typeof facts>>) =>
    findBwrap((path) => found[path] ?? null)
  expect(at({ '/usr/bin/bwrap': facts() })).toEqual({
    ok: true,
    path: '/usr/bin/bwrap',
    setuid: false,
  })
  expect(at({ '/bin/bwrap': facts({ mode: 0o104755 }) })).toMatchObject({
    path: '/bin/bwrap',
    setuid: true,
  })
  for (const bad of [
    { file: false },
    { uid: 1000 },
    { mode: 0o100775 },
    { mode: 0o100757 },
    { mode: 0o100644 },
  ])
    expect(at({ '/usr/bin/bwrap': facts(bad) }), JSON.stringify(bad)).toMatchObject({ ok: false })
  expect(at({})).toEqual({ ok: false, reason: 'bwrap isn’t installed.' })
})

const deps = { home: '/x', forbidden: [] }
const passed: ProbeResult = { passed: true, checks: [] }

test('the answer is "not passed" until each probe has passed, and Codex is never called confined', async () => {
  expect(confinementState()).toMatchObject({
    networkOff: { passed: false },
    networkOn: { passed: false },
    codexConfined: false,
  })
  const seen: boolean[] = []
  await testConfinement(deps, async ({ network }: ProbeDeps) => {
    seen.push(network)
    expect(confinementState().networkOn.passed).toBe(false)
    expect(confinementState().networkOff.passed).toBe(network)
    return passed
  })
  expect(seen).toEqual([false, true])
  expect(confinementState()).toEqual({
    networkOff: passed,
    networkOn: passed,
    codexConfined: false,
  })
})

test('an older test that ends late doesn’t overwrite a newer one', async () => {
  let finish: (result: ProbeResult) => void = () => undefined
  const slow = testConfinement(deps, () => new Promise((resolve) => (finish = resolve)))
  const failed: ProbeResult = { passed: false, reason: 'no', checks: [] }
  await testConfinement(deps, async () => failed)
  finish(passed)
  await slow
  expect(confinementState()).toMatchObject({ networkOff: failed, networkOn: failed })
})
