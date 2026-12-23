import { expect, test } from 'vitest'
import * as contract from '../src/index.ts'

// RT.CX-1: signing Codex in from the browser. More examples than the one that `schemas-cases-coding.ts` has for each schema.

const id = '5f0c9a52-6d3e-4c1a-9f0b-2a7d1c3e4b5f'
const waiting = {
  ...{ id, state: 'waiting', address: 'https://auth.openai.com/codex/device' },
  ...{ code: 'ABCD-12345', secondsLeft: 900 },
}

test.each([
  ['CodingSignedInSchema', 'unknown', 'maybe'],
  ['SignInCodeSchema', 'ABCD-12345', 'abcd-12345'],
  ['CodingSignInOutcomeSchema', 'unconfirmed', 'waiting'],
  // How it ended is missing.
  ['CodingSignInRunSchema', waiting, { id, state: 'ended' }],
  ['CodingSignInSchema', { status: 'signed_out', run: null }, { status: 'signed_out' }],
  ['StartCodingSignInRequestSchema', { password: 'made up' }, { password: 'x'.repeat(1025) }],
] as const)('%s takes the one and refuses the other', (name, valid, invalid) => {
  expect(contract[name].safeParse(valid).success).toBe(true)
  expect(contract[name].safeParse(invalid).success).toBe(false)
})
