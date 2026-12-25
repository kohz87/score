import {
  ContextTokensSchema,
  ModelProviderIdSchema,
  type CodingRuntimeInfo,
  type CreateModelProviderRequest,
  type KeyReader,
  type ModelPricing,
  type ModelProvider,
  type ModelProviderKind,
  type PriceStatus,
} from '@score/contract'
import { runtimeLabel } from '../../components/runtime-label.ts'

// The words and states of Settings › Connections for Score's own endpoints, their keys and prices (RT.R2-13). Pure.

export const KIND_LABELS: Readonly<Record<ModelProviderKind, string>> = {
  'openai-compatible': 'OpenAI-compatible',
  anthropic: 'Anthropic API',
  openai: 'OpenAI API',
  google: 'Gemini API',
}

/** Addresses nobody has to type. The server keeps its own list: list prices count only at these. */
export const PRESETS: readonly {
  name: string
  kind: ModelProviderKind
  baseUrl: string
}[] = [
  { name: 'Anthropic API', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' },
  { name: 'OpenAI API', kind: 'openai', baseUrl: 'https://api.openai.com/v1' },
  {
    name: 'Gemini API',
    kind: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  { name: 'xAI API', kind: 'openai-compatible', baseUrl: 'https://api.x.ai/v1' },
  { name: 'OpenRouter', kind: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1' },
  { name: 'NanoGPT', kind: 'openai-compatible', baseUrl: 'https://nano-gpt.com/api/v1' },
]

const originOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : null)

export function hasListPrices(kind: ModelProviderKind, baseUrl: string): boolean {
  const origin = originOf(baseUrl)
  return PRESETS.some((preset) => preset.kind === kind && originOf(preset.baseUrl) === origin)
}

export const PRICING_LABELS: Readonly<Record<ModelPricing, string>> = {
  list: 'From the price list',
  person: 'I type them in',
  free: 'Free',
  none: 'Not known',
}

/** What the form offers as prices: a list only at an address the list knows, "Free" only for a local server. */
export function pricingChoices(at: {
  kind: ModelProviderKind
  baseUrl: string
  local: boolean
}): ModelPricing[] {
  return [
    ...(hasListPrices(at.kind, at.baseUrl) ? (['list'] as const) : []),
    ...(at.local ? (['free'] as const) : []),
    'person',
    'none',
  ]
}

export const asksForPrices = (provider: Pick<ModelProvider, 'pricing'>) =>
  provider.pricing === 'person'

/** The id made from a name, or '' when the name has no letter or digit to make one from. */
export function idFromName(name: string): string {
  const id = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 32)
    .replace(/^-+|-+$/g, '')
    // `-origin` at the end is kept free for a key from the environment.
    .replace(/(?:-origin)+$/, '')
  return ModelProviderIdSchema.safeParse(id).success ? id : ''
}

export type EndpointDraft = {
  name: string
  baseUrl: string
  kind: ModelProviderKind
  local: boolean
  pricing: ModelPricing
}

export function endpointRequest(draft: EndpointDraft): CreateModelProviderRequest | null {
  const label = draft.name.trim()
  const id = idFromName(label)
  const baseUrl = draft.baseUrl.trim()
  if (!id || !baseUrl) return null
  const { kind, local } = draft
  const choices = pricingChoices({ kind, baseUrl, local })
  const pricing = choices.includes(draft.pricing) ? draft.pricing : choices[0]!
  return { id, kind, label, baseUrl, local, pricing }
}

type KeyFacts = Pick<ModelProvider, 'key' | 'keyProblem'>
export type KeyState = {
  text: string
  tone: 'ok' | 'warn' | 'off'
  /** The panel's button, or null where Score has no say over the key. */
  action: 'Add key' | 'Change key' | 'Add key again' | null
}

export function keyState({ key, keyProblem }: KeyFacts): KeyState {
  if (key)
    return key.source === 'environment'
      ? { text: `Key …${key.last4}, from the environment`, tone: 'ok', action: null }
      : { text: `Key …${key.last4}`, tone: 'ok', action: 'Change key' }
  switch (keyProblem) {
    case null:
      return { text: 'No key', tone: 'off', action: 'Add key' }
    case 'unreadable':
      return { text: 'Add this key again', tone: 'warn', action: 'Add key again' }
    case 'env_other_origin':
      return {
        text: 'The key from the environment is for another address',
        tone: 'warn',
        action: null,
      }
    case 'env_no_origin':
      return {
        text: 'The key from the environment doesn’t say which address it is for',
        tone: 'warn',
        action: null,
      }
  }
  const never: never = keyProblem
  return never
}

/** A local server may need no key; any other can't answer without one. */
export const canAnswer = (provider: Pick<ModelProvider, 'key' | 'keyProblem' | 'local'>) =>
  provider.key !== null || (provider.local && provider.keyProblem === null)

export type EngineState = { text: string; tone: 'ok' | 'warn' }

export function scoreEngineState(providers: readonly ModelProvider[] | undefined): EngineState {
  if (!providers) return { text: 'Couldn’t check', tone: 'warn' }
  if (providers.length === 0) return { text: 'Needs an endpoint', tone: 'warn' }
  return providers.some(canAnswer)
    ? { text: 'Ready', tone: 'ok' }
    : { text: 'Needs a key', tone: 'warn' }
}

export function programState(info: Pick<CodingRuntimeInfo, 'state'> | undefined): EngineState {
  if (!info) return { text: 'Couldn’t check', tone: 'warn' }
  switch (info.state) {
    case 'ready':
      return { text: 'Installed', tone: 'ok' }
    case 'untested_version':
      return { text: 'Ready, newer than tested', tone: 'ok' }
    case 'not_installed':
      return { text: 'Not installed', tone: 'warn' }
    case 'not_supported':
      return { text: 'Turned off', tone: 'warn' }
  }
  const never: never = info.state
  return never
}

export function joinNames(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`
}

/** Everything the person agrees to with the tick: another agent, name or engine makes another list. */
export const readersMark = (readers: readonly KeyReader[]) =>
  JSON.stringify(readers.map(({ agentId, name, engine }) => [agentId, name, engine]).sort())

export function readersLine(readers: readonly KeyReader[]): string {
  if (readers.length === 0) return 'No agent can read it.'
  const names = readers
    .map(({ name, engine }) => `${name} (${runtimeLabel(engine) ?? 'Hermes'})`)
    .join(', ')
  return `These agents run as your account and could read this key: ${names}.`
}

export function pricesLine(status: PriceStatus, day: (iso: string) => string): string {
  if (!status.fetchedAt) return 'No prices yet.'
  return `Prices from ${day(status.fetchedAt)}${status.stale ? '. They may be out of date' : ''}.`
}

export function heldLine(held: number): string | null {
  if (held === 0) return null
  return held === 1
    ? '1 price was kept at its old value, because the new one looked wrong.'
    : `${held} prices were kept at their old value, because the new ones looked wrong.`
}

/** A context length as typed (`128000`, `128 000`, `128k`): null for an empty field, undefined for anything else. */
export function typedTokens(text: string): number | null | undefined {
  // A comma or a space counts only between thousands: `1,5k` is no 15000.
  const trimmed = text
    .trim()
    .toLowerCase()
    .replace(/^\d{1,3}(?:[ ,]\d{3})+$/, (grouped) => grouped.replace(/[ ,]/g, ''))
  if (trimmed === '') return null
  if (!/^\d+k?$/.test(trimmed)) return undefined
  const tokens = trimmed.endsWith('k') ? Number(trimmed.slice(0, -1)) * 1000 : Number(trimmed)
  return ContextTokensSchema.safeParse(tokens).data
}

/** USD per million tokens as typed: a number the server takes, null for an empty field, undefined for anything else. */
export function typedUsd(text: string): number | null | undefined {
  const trimmed = text.trim().replace(',', '.')
  if (trimmed === '') return null
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return undefined
  const value = Number(trimmed)
  return value <= 100_000 ? value : undefined
}
