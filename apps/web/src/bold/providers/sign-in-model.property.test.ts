import type { CodingRuntimeInfo } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { programProblem, signInState } from './sign-in-model.ts'

const VERSIONS = ['0.160.1', '0.170.0', '0.180.0'] as const
const version = fc.constantFrom(...VERSIONS)
const agent = fc.record({
  runtime: fc.constantFrom('codex' as const, 'claude-code' as const),
  cli: fc.record({
    state: fc.constant('untested_version' as const),
    version: fc.option(version),
    testedVersions: fc.constant<string[]>([]),
    problem: fc.option(fc.constantFrom('It dropped --sandbox.', 'It dropped exec.')),
  }),
})
const info = (state: CodingRuntimeInfo['state'], installed: string) =>
  ({ runtime: 'codex', state, version: installed }) as CodingRuntimeInfo
const signedIn = { status: 'signed_in' as const, run: null }

test('a problem is said only when an agent on that very version reported it (CX2-f)', () => {
  fc.assert(
    fc.property(version, fc.array(agent, { maxLength: 8 }), (installed, agents) => {
      const found = programProblem(info('untested_version', installed), agents)
      const same = agents.filter(
        ({ runtime, cli }) => runtime === 'codex' && cli.version === installed,
      )
      if (found === null) expect(same[0]?.cli.problem ?? null).toBeNull()
      else expect(same.map(({ cli }) => cli.problem)).toContain(found)
      // A tested version has none, whatever an agent once said.
      expect(programProblem(info('ready', installed), agents)).toBeNull()
    }),
  )
})

test('a newer version alone is no warning; a problem always is (CX2-f)', () => {
  const newer = info('untested_version', '0.170.0')
  expect(signInState(newer, signedIn, false)).toEqual({
    text: 'Ready, newer than tested',
    tone: 'ok',
  })
  for (const state of ['ready', 'untested_version'] as const)
    for (const pending of [true, false])
      expect(signInState(info(state, '0.170.0'), signedIn, pending, 'It broke.')).toEqual({
        text: 'Can’t run',
        tone: 'warn',
      })
})
