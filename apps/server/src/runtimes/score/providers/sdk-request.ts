import type { LanguageModelV4CallOptions, LanguageModelV4Prompt } from '@ai-sdk/provider'
import { ModelError, type ModelPart, type ModelRequest } from '../types.ts'
import type { KindAdapter } from './kind.ts'

export const IMAGE_NOT_SHOWN = '[image not shown to this model]'

/** A `ModelRequest` as the packages take it. The signal is added where the reply is read. */
export function toCallOptions(
  req: Omit<ModelRequest, 'signal'>,
  adapter: Pick<KindAdapter, 'efforts' | 'options'>,
): LanguageModelV4CallOptions {
  // Tools come with R3. Leaving them out silently would send another conversation than the one asked for.
  if (req.tools.length > 0 || req.replay !== null) throw new ModelError('bad_request')
  const prompt: LanguageModelV4Prompt = []
  if (req.system !== '') prompt.push({ role: 'system', content: req.system })
  for (const { role, parts } of req.messages) {
    if (role === 'tool') throw new ModelError('bad_request')
    prompt.push({ role, content: parts.map((part) => ({ type: 'text', text: textOf(part) })) })
  }
  const known = req.effort !== null && adapter.efforts.includes(req.effort)
  return {
    prompt,
    maxOutputTokens: req.maxOutputTokens,
    providerOptions: adapter.options(known ? req.effort : null, req.model),
  }
}

function textOf(part: ModelPart): string {
  if (part.kind === 'text') return part.text
  if (part.kind === 'image') return IMAGE_NOT_SHOWN
  throw new ModelError('bad_request')
}
