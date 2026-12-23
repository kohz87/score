import type { ModelProviderKind } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { mapJob } from '../../src/domain/hermes-copy/map-job.ts'
import { planCopy } from '../../src/domain/hermes-copy/plan.ts'
import { PRESETS } from '../../src/runtimes/score/presets.ts'
import { hermesJob } from './copied-work-helpers.ts'
import { foundOf, haveOf } from './copy-helpers.ts'

const ADDRESS = new Map(PRESETS.map(({ id, baseUrl }) => [id, new URL(baseUrl).origin]))
const provider = fc
  .record({
    // An id is what a person called it: also the name of another provider.
    id: fc.constantFrom('anthropic', 'openai', 'openrouter', 'mine', 'work'),
    at: fc.constantFrom(...PRESETS, null),
    hasKey: fc.boolean(),
  })
  .map(({ id, at, hasKey }) => ({
    ...{ id, hasKey, kind: (at?.kind ?? 'openai') as ModelProviderKind },
    origin: at ? new URL(at.baseUrl).origin : 'https://proxy.example',
  }))
const NAMES = { anthropic: 'anthropic', openai: 'openai', 'openai-api': 'openai' }

test('R7-5f: a job’s model goes to the address Hermes used, and nowhere else, as the agent’s own does', () => {
  const met = { kept: 0, otherId: 0, trap: 0 }
  fc.assert(
    fc.property(
      fc.uniqueArray(provider, { selector: ({ id }) => id, maxLength: 5 }),
      fc.constantFrom('anthropic', 'openai', 'openai-api', 'elsewhere'),
      (providers, name) => {
        const ref = { provider: name, model: 'example/large' }
        const have = { now: '2026-12-21T08:00:00.000Z', hostZone: 'UTC', shownZone: 'UTC' }
        const mapped = mapJob(hermesJob({ model: ref }), { ...have, providers })
        const model = mapped.job!.model
        const agent = planCopy(
          foundOf({ model: { ...ref, fallbacks: [], signIn: 'key' } }),
          ...(['score', haveOf({ providers })] as const),
        ).profile.model
        expect(model ?? null).toEqual(agent && { model: agent.model, provider: agent.providerId })
        const address = ADDRESS.get(NAMES[name as keyof typeof NAMES])
        const there = providers.filter((one) => one.hasKey && one.origin === address)
        expect(Boolean(model)).toBe(there.length > 0)
        if (model) {
          expect(there.map(({ id }) => id)).toContain(model.provider)
          met.kept += 1
          if (model.provider !== name) met.otherId += 1
        } else {
          expect(mapped.why).toContain('Uses the agent’s model.')
          if (providers.some((one) => one.id === name && one.hasKey)) met.trap += 1
        }
      },
    ),
    { numRuns: 400 },
  )
  expect(Math.min(met.kept, met.otherId, met.trap)).toBeGreaterThan(10)
})
