import fc from 'fast-check'
import { expect, test } from 'vitest'
import { withoutMcpSecrets } from '../src/domain/mcp-servers/store.ts'
import { redactValue, withoutSecrets } from '../src/redact.ts'

// NEW R3-11j: values that overlap, or begin or end with one another, are taken out whole, in whatever order they are given.

/** Few letters, so that they overlap all the time. The text around them is in others. */
const value = fc.string({ unit: fc.constantFrom('a', 'b', '"', '\n'), minLength: 1, maxLength: 5 })
const values = fc
  .array(value, { minLength: 1, maxLength: 5 })
  // Each with one it begins with, ends with, or both.
  .chain((all) => fc.array(fc.constantFrom(...all, ...all.map((one) => one + all[0]), ...all.map((one) => all[0] + one)), { minLength: 1, maxLength: 5 })) // prettier-ignore
const text = (all: readonly string[]) =>
  fc
    .array(fc.oneof(fc.constantFrom(...all), value, fc.constantFrom('X', 'YZ', ' ')), {
      maxLength: 10,
    })
    .map((parts) => parts.join(''))

/** Marks every letter of every place where one stands, one after another. */
function leftOf(whole: string, all: readonly string[]): string {
  const hidden = new Set<number>()
  for (const one of all)
    for (let at = 0; at + one.length <= whole.length; at += 1)
      if (whole.startsWith(one, at)) for (let n = 0; n < one.length; n += 1) hidden.add(at + n)
  return [...whole].filter((_, at) => !hidden.has(at)).join('')
}

test('nothing of any value stays, and everything else does', () => {
  let overlaps = 0
  fc.assert(
    fc.property(
      values.chain((all) => fc.tuple(fc.constant(all), text(all), fc.shuffledSubarray(all, { minLength: all.length }))), // prettier-ignore
      ([all, whole, shuffled]) => {
        const clean = withoutSecrets(whole, all)
        expect(clean.replaceAll('[redacted]', '')).toBe(leftOf(whole, all))
        expect(withoutSecrets(whole, shuffled)).toBe(clean)
        // As the tools and the page ask for it, with the way JSON writes a value.
        const spelled = all.flatMap((one) => [one, JSON.stringify(one).slice(1, -1)])
        expect(withoutMcpSecrets(whole, all).replaceAll('[redacted]', '')).toBe(leftOf(whole, spelled)) // prettier-ignore
        if (all.some((one) => all.some((two) => one !== two && one.startsWith(two)))) overlaps += 1
      },
    ),
    { numRuns: 3000 },
  )
  expect(overlaps).toBeGreaterThan(300)
})

test('the one from the review: an ID that a token begins with', () => {
  const [id, token] = ['made-up-id-7', 'made-up-id-7.QmFzZVJhbmRvbVZhbHVl']
  for (const all of [
    [id, token],
    [token, id],
  ]) {
    // prettier-ignore
    expect(withoutMcpSecrets(`it is ${token}.`, all)).toBe('it is [redacted].')
    expect(redactValue({ text: token }, all)).toEqual({ text: '[redacted]' })
  }
})
