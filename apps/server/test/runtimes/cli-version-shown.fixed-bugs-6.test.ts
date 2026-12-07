import fc from 'fast-check'
import { expect, test } from 'vitest'
import { CodingRuntime } from '../../src/runtimes/coding/service.ts'

// 3.15.3 review (e1e36f5b): a failed help check is remembered for a minute for the agent page, but a version that has
// since passed the check (a run passed it) must not keep showing the old failure.

type Shown = (driver: unknown, version: string) => Promise<string | null>
function shown(options: { checked: boolean; ageMs: number }) {
  const key = 'claude-code@9.9.9'
  let rechecks = 0
  const self = {
    shownProblems: new Map([
      [key, { at: Date.now() - options.ageMs, problem: 'a transient failure' }],
    ]),
    checkedVersions: () => new Set(options.checked ? [key] : []),
    checkVersion: async () => {
      rechecks += 1
      return null
    },
  }
  // The method is protected and reads only these three members of `this`, so it runs against a stub of them (a real
  // runtime would spawn CLI probes). `any` because TypeScript cannot reach a protected prototype member.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const method = (CodingRuntime.prototype as any).versionProblemShown as Shown
  const call = () => method.call(self, { runtime: 'claude-code' }, '9.9.9')
  return { call, rechecks: () => rechecks }
}

test('a remembered failure gives way to a version that has passed the check since', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 0, max: 59_000 }), async (ageMs) => {
      const probe = shown({ checked: true, ageMs })
      expect(await probe.call()).toBeNull()
      expect(probe.rechecks()).toBe(1)
    }),
    { numRuns: 25 },
  )
})

test('a failure for a version that has not passed is still remembered for the minute', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 0, max: 59_000 }), async (ageMs) => {
      const probe = shown({ checked: false, ageMs })
      expect(await probe.call()).toBe('a transient failure')
      expect(probe.rechecks()).toBe(0)
    }),
    { numRuns: 25 },
  )
})
