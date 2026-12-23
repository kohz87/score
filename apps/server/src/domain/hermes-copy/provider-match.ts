import {
  ModelNameSchema,
  type ModelChoice,
  type ModelProviderKind,
  type ModelRef,
} from '@score/contract'
import { PRESETS, presetOf } from '../../runtimes/score/presets.ts'

export interface ScoreProvider {
  id: string
  kind: ModelProviderKind
  origin: string
  hasKey: boolean
}

/** (unverified) Hermes' names for the providers whose addresses Score knows. Any other one is never guessed. */
const PRESET_OF: ReadonlyMap<string, string> = new Map([
  ...PRESETS.map(({ id }) => [id, id] as const),
  ['openai-api', 'openai'],
  ['gemini', 'google'],
  ['nano-gpt', 'nanogpt'],
])

/**
 * The same model at a provider of Score's, for an agent and for a job. By its address: the id of a provider is only a name
 * that a person gave it, and it may lead somewhere else.
 */
export function modelAt(
  ref: ModelRef,
  providers: readonly ScoreProvider[],
): { choice: ModelChoice } | { why: string } {
  const preset = PRESET_OF.get(ref.provider)
  const label = PRESETS.find(({ id }) => id === preset)?.label ?? ref.provider
  const provider = providers.find(
    ({ kind, origin, hasKey }) =>
      hasKey && preset !== undefined && presetOf(kind, origin)?.id === preset,
  )
  if (!provider) return { why: `Score has no key for ${label}.` }
  const model = ModelNameSchema.safeParse(ref.model)
  return model.success
    ? { choice: { providerId: provider.id, model: model.data } }
    : { why: 'Score can’t use a model with this name.' }
}
