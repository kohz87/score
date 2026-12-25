import { anthropicModelCapabilities } from '@ai-sdk/anthropic'
import { googleModelCapabilities } from '@ai-sdk/google'
import { openaiModelCapabilities } from '@ai-sdk/openai'
import type { ProviderKind } from '../types.ts'

/** The levels each kind has a word for. */
const KIND_EFFORTS: Readonly<Record<ProviderKind, readonly string[]>> = {
  anthropic: ['low', 'medium', 'high', 'xhigh', 'max'],
  google: ['minimal', 'low', 'medium', 'high'],
  openai: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  'openai-compatible': ['low', 'medium', 'high'],
}

interface Reasoning {
  support?: unknown
  efforts?: readonly string[]
}

/** What the vendor's package says of this very model; undefined when it isn't in its list. */
function listed(kind: ProviderKind, model: string): Reasoning | undefined {
  switch (kind) {
    case 'anthropic':
      return anthropicModelCapabilities(model)?.endpoints.messages.capabilities.reasoning
    case 'google':
      return googleModelCapabilities(model)?.endpoints.generateContent?.capabilities.reasoning
    case 'openai':
      return openaiModelCapabilities(model)?.endpoints.responses?.capabilities.reasoning
    case 'openai-compatible':
      return undefined
  }
}

/** A dated name (`-20250929`, `-2025-08-07`) is the same model as the one without the date. */
const undated = (model: string) => model.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, '')

/**
 * The effort levels a model takes: none when its vendor's package lists it without any. A model nobody lists, and every
 * model of an OpenAI-compatible endpoint, gets the levels of its kind: Score doesn't know better.
 */
export function effortsOf(kind: ProviderKind, model: string): readonly string[] {
  const known = listed(kind, model) ?? listed(kind, undated(model))
  if (!known) return KIND_EFFORTS[kind]
  if (known.support === false) return []
  const { efforts } = known
  return efforts ? KIND_EFFORTS[kind].filter((level) => efforts.includes(level)) : []
}
