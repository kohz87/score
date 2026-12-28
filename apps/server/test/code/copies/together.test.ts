import { expect, test } from 'vitest'
import { together } from '../../../src/code/copies/together.ts'

test('when one fails, the others of its lot are over before it is told, and no later one begins', async () => {
  const [begun, over]: [number[], number[]] = [[], []]
  const all = Array.from({ length: 40 }, (_, n) => n)
  const work = async (n: number) => {
    begun.push(n)
    if (n === 0) throw new Error('First.')
    await new Promise((done) => setTimeout(done, n % 7))
    over.push(n)
  }
  await expect(together(all, work)).rejects.toThrow('First.')
  expect(begun).toHaveLength(32)
  expect(over).toHaveLength(31)
})
