import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { LiveModels } from '../../../src/hermes/live/models.ts'

type Providers = ConstructorParameters<typeof LiveModels>[0] extends () => Promise<infer P>
  ? NonNullable<P>
  : never

const providers = (model: string): Providers => [
  { slug: 'nous', name: 'Nous Portal', authenticated: true, models: [model] },
]

test('a model list is cached for at most five seconds (property)', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 0, max: 4_999 }), async (age) => {
      let now = 0
      const load = vi.fn(async () => providers('old-model'))
      const models = new LiveModels(load, () => now)
      await models.list()
      now = age
      await models.list()
      expect(load).toHaveBeenCalledTimes(1)
    }),
    { numRuns: 15 },
  )
})

test('a partial gateway answer is replaced after five seconds, not kept for thirty (property)', async () => {
  const answer = fc.integer({ min: 5_001, max: 30_000 })
  await fc.assert(
    fc.asyncProperty(answer, async (age) => {
      let now = 0
      let model = 'partial-answer'
      const models = new LiveModels(
        async () => providers(model),
        () => now,
      )
      expect((await models.list()).map((item) => item.model)).toEqual(['partial-answer'])
      model = 'complete-answer'
      now = age
      expect((await models.list()).map((item) => item.model)).toEqual(['complete-answer'])
    }),
    { numRuns: 15 },
  )
})
