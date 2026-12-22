import type { ProviderKind } from './types.ts'

/** A provider whose address Score knows, so that nobody has to type it and its list prices can count. */
export interface Preset {
  id: string
  label: string
  kind: ProviderKind
  baseUrl: string
  /** Its name in the price list. */
  priceList: string | null
  /** Which cost field of its replies to read. */
  costField: 'openrouter' | 'xai' | 'nanogpt' | null
}

// (unverified) Every `priceList` name, and the addresses of Anthropic, OpenRouter, NanoGPT and xAI: written from memory, not
// yet compared with a price list or a real reply. The addresses of OpenAI and Google are the defaults of their packages.
export const PRESETS: readonly Preset[] = [
  {
    id: 'anthropic',
    label: 'Anthropic',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    priceList: 'anthropic', // (unverified)
    costField: null,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    priceList: 'openai', // (unverified)
    costField: null,
  },
  {
    id: 'google',
    label: 'Google',
    kind: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    priceList: 'google', // (unverified)
    costField: null,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    priceList: 'openrouter', // (unverified)
    costField: 'openrouter',
  },
  {
    id: 'nanogpt',
    label: 'NanoGPT',
    kind: 'openai-compatible',
    baseUrl: 'https://nano-gpt.com/api/v1',
    priceList: 'nano-gpt', // (unverified)
    costField: 'nanogpt',
  },
  {
    id: 'xai',
    label: 'xAI API',
    kind: 'openai-compatible',
    baseUrl: 'https://api.x.ai/v1',
    priceList: 'xai', // (unverified)
    costField: 'xai',
  },
]

/** The preset at this address, or null for one a person typed. Both must match: list prices count for a preset only. */
export function presetOf(kind: ProviderKind, origin: string): Preset | null {
  return (
    PRESETS.find((preset) => preset.kind === kind && new URL(preset.baseUrl).origin === origin) ??
    null
  )
}
