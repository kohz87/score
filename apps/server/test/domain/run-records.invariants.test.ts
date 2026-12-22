import { ProfileNameSchema as ContractName } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { ProfileNameSchema as HermesName } from '../../src/hermes/live/paths.ts'

// Run rows are read with the contract's pattern, Hermes paths are built with the adapter's own: they must agree,
// or a run of a profile Hermes accepts could not be read back.
const id = fc.oneof(
  fc.string(),
  fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,70}$/),
  fc.constantFrom('', 'lead', '-lead', 'Lead', 'a'.repeat(64), 'a'.repeat(65)),
)

test('the run row and the Hermes adapter accept the same agent ids', () => {
  fc.assert(
    fc.property(id, (value) => {
      expect(ContractName.safeParse(value).success).toBe(HermesName.safeParse(value).success)
    }),
    { numRuns: 500 },
  )
})
