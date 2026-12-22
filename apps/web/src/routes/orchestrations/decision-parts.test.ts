import { CostSourceSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { sourceName } from './decision-parts.tsx'

test('each cost source has a name of its own', () => {
  const names = CostSourceSchema.options.map(sourceName)
  expect(new Set(names).size).toBe(names.length)
  expect(sourceName('score')).toBe('Score agents')
})
