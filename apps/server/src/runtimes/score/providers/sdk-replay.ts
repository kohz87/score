import type {
  JSONObject,
  LanguageModelV4StreamPart,
  SharedV4ProviderMetadata,
  SharedV4ProviderOptions,
} from '@ai-sdk/provider'
import type { ModelPart, OpaqueState, ToolCall } from '../types.ts'
import type { KindAdapter } from './kind.ts'

// What a vendor needs back of its own replies while a turn uses tools: signed reasoning, mostly (RT-runtime.md 4.2). It stays
// in memory, and goes only to the provider and model it came from.

/** One piece of a reply, in the order they began. A call has no text here. */
export interface ReplyItem {
  type: 'reasoning' | 'text' | 'call'
  text: string
  metadata?: SharedV4ProviderMetadata | SharedV4ProviderOptions | undefined
}

/** A reply with calls. The text and the calls say which stored message it belongs to. */
interface ReplayStep {
  items: readonly ReplyItem[]
  text: string
  calls: readonly ToolCall[]
}

/** The class is the check: only an object made here is taken back, whatever `OpaqueState.data` holds. */
class Replay {
  readonly steps: readonly ReplayStep[]
  constructor(steps: readonly ReplayStep[]) {
    this.steps = steps
  }
}

export interface Origin {
  providerId: string
  model: string
}

/** The steps of this very provider and model, oldest first. Another's data counts as none. */
export function stepsOf(state: OpaqueState | null, origin: Origin): readonly ReplayStep[] {
  const same = state?.providerId === origin.providerId && state.model === origin.model
  return same && state.data instanceof Replay ? state.data.steps : []
}

/** The state after one more reply with calls; null while nothing in the turn has to go back. */
export function stateAfter(
  before: readonly ReplayStep[],
  origin: Origin,
  adapter: Pick<KindAdapter, 'replay'>,
  reply: { items: readonly ReplyItem[]; calls: readonly ToolCall[] },
): OpaqueState | null {
  const items = adapter.replay(reply.items)
  const needed = items.some((item) => item.type === 'reasoning' || item.metadata)
  if (!needed && before.length === 0) return null
  const { providerId, model } = origin
  // A step that needs nothing is kept too: steps and messages are matched by counting from the last.
  const steps = [...before, { items, calls: reply.calls, text: textOf(reply.items) }]
  return { providerId, model, data: new Replay(steps) }
}

/**
 * Whether this step is what the message was stored from. A message that lost a key on the way to the transcript isn't: it
 * goes without the vendor's data, because the data belongs to the words as they were.
 */
export function belongsTo(step: ReplayStep, parts: readonly ModelPart[]): boolean {
  const text = parts.map((part) => (part.kind === 'text' ? part.text : '')).join('')
  const calls = parts.filter((part) => part.kind === 'tool_call')
  return (
    (text === step.text || (text === '' && step.text.trim() === '')) &&
    calls.length === step.calls.length &&
    calls.every(
      ({ name, args }, index) =>
        name === step.calls[index]!.name &&
        JSON.stringify(args) === JSON.stringify(step.calls[index]!.args),
    )
  )
}

const textOf = (items: readonly ReplyItem[]) =>
  items.map((item) => (item.type === 'text' ? item.text : '')).join('')

/** Collects the pieces of one reply. A vendor's data can come with any part of a piece, also with an empty one. */
export class ReplyItems {
  readonly items: ReplyItem[] = []
  private readonly open = new Map<string, ReplyItem>()

  see(part: LanguageModelV4StreamPart): void {
    switch (part.type) {
      case 'reasoning-start':
      case 'text-start':
        // An id that is used again begins a new piece.
        this.open.delete(keyOf(part))
        this.add(part, '')
        break
      case 'reasoning-delta':
      case 'text-delta':
        this.add(part, part.delta)
        break
      case 'reasoning-end':
      case 'text-end':
        this.add(part, '')
        break
      case 'tool-call':
        this.items.push({ type: 'call', text: '', metadata: part.providerMetadata })
        break
    }
  }

  private add(
    part: { type: string; id: string; providerMetadata?: SharedV4ProviderMetadata },
    text: string,
  ) {
    const key = keyOf(part)
    let item = this.open.get(key)
    if (!item) {
      item = { type: part.type.startsWith('text') ? 'text' : 'reasoning', text: '' }
      this.items.push(item)
      this.open.set(key, item)
    }
    item.text += text
    item.metadata = merged(item.metadata, part.providerMetadata)
  }
}

const keyOf = ({ type, id }: { type: string; id: string }) => `${type.split('-')[0]}:${id}`

/** Later data wins, but an empty field never takes away one that was there. */
function merged(
  old: ReplyItem['metadata'],
  more: SharedV4ProviderMetadata | undefined,
): ReplyItem['metadata'] {
  if (!more) return old
  const result: SharedV4ProviderMetadata = { ...old }
  for (const [name, fields] of Object.entries(more)) {
    const there = Object.entries(fields).filter(
      ([, value]) => value !== null && value !== undefined,
    )
    result[name] = { ...result[name], ...Object.fromEntries(there) } as JSONObject
  }
  return result
}

/** The item with only these fields of its data, under the name the package reads them from. */
export function onlyFields(item: ReplyItem, name: string, fields: readonly string[]): ReplyItem {
  const data = item.metadata?.[name]
  const picked: JSONObject = {}
  for (const field of fields) {
    const value = data?.[field]
    if (value !== undefined && value !== null) picked[field] = value
  }
  const { type, text } = item
  return Object.keys(picked).length === 0
    ? { type, text }
    : { type, text, metadata: { [name]: picked } }
}
