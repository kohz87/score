import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ProviderKeys } from '../../../src/auth/provider-keys.ts'
import { createProvider, type ProviderRow } from '../../../src/runtimes/score/providers/create.ts'
import type { ReadPicture } from '../../../src/runtimes/score/providers/sdk-request.ts'
import { PRESETS } from '../../../src/runtimes/score/presets.ts'
import {
  LIMITS,
  type ModelEvent,
  type ModelRequest,
  type ProviderKind,
} from '../../../src/runtimes/score/types.ts'

export const FIXTURES = join(import.meta.dirname, '../../fixtures/providers')
export const KINDS = ['anthropic', 'google', 'openai', 'openai-compatible'] as const
/** Not shaped like a real key, so that the search over the fixtures and sources stays clean. */
export const KEY = 'made-up-key-for-tests-0001'

/** Cases whose body is a stream sent with status 200. */
export const REPLIES = [
  'text',
  'reasoning',
  'refusal',
  'length',
  'error-after-text',
  'bad-json',
  'cut-arguments',
  'tool-call',
  'no-usage',
  'zero-usage',
  'three-calls',
  'text-and-call',
  'reasoning-and-call',
  'empty-arguments',
  'bad-arguments',
  'same-id',
  'calls-length',
  'stop-with-call',
  'no-call',
] as const
export const ERRORS = {
  auth: 401,
  'model-unavailable': 404,
  'rate-limit': 429,
  overloaded: 503,
  'context-full': 400,
} as const

export const fixture = (kind: ProviderKind, file: string): Buffer =>
  readFileSync(join(FIXTURES, kind, file))

export function rowOf(kind: ProviderKind, change: Partial<ProviderRow> = {}): ProviderRow {
  const preset = PRESETS.find((entry) => entry.kind === kind)
  if (!preset) throw new Error(`No preset of kind ${kind}`)
  const origin = new URL(preset.baseUrl).origin
  return {
    id: 'made-up',
    kind,
    baseUrl: preset.baseUrl,
    origin,
    local: false,
    keySealed: null,
    ...change,
  }
}

export const keysWith = (key: string | null): ProviderKeys => ({
  seal: () => {
    throw new Error('Not used here')
  },
  keyFor: () => key,
  describe: () => ({ key: null, problem: null }),
  hasEnvironmentKey: () => false,
})

export const ask = (change: Partial<ModelRequest> = {}): ModelRequest => ({
  model: 'made-up-model',
  system: 'Answer briefly.',
  messages: [{ role: 'user', parts: [{ kind: 'text', text: 'Say good morning.' }] }],
  tools: [],
  maxOutputTokens: LIMITS.maxOutputTokens,
  effort: null,
  signal: new AbortController().signal,
  replay: null,
  ...change,
})

export interface Sent {
  url: string
  init: RequestInit
}

/** A `fetch` that answers with these pieces, and remembers what it was asked. */
export function serve(
  pieces: Uint8Array | Uint8Array[],
  init: ResponseInit = {},
): { fetch: typeof fetch; sent: Sent[] } {
  const sent: Sent[] = []
  return {
    sent,
    fetch: async (input, request) => {
      sent.push({ url: String(input), init: request ?? {} })
      const left = [pieces].flat()
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          const piece = left.shift()
          if (piece) controller.enqueue(new Uint8Array(piece))
          else controller.close()
        },
      })
      return new Response(body, init)
    },
  }
}

export interface Outcome {
  events: ModelEvent[]
  error: unknown
}

/** Everything one reply gives: its events, and what it threw. */
export async function read(
  kind: ProviderKind,
  fetch: typeof globalThis.fetch,
  change: {
    row?: Partial<ProviderRow>
    ask?: Partial<ModelRequest>
    key?: string | null
    readPicture?: ReadPicture
  } = {},
): Promise<Outcome> {
  const { key = KEY, readPicture } = change
  const deps = { keys: keysWith(key), fetch, readPicture }
  const provider = createProvider(rowOf(kind, change.row), deps)
  const events: ModelEvent[] = []
  try {
    for await (const event of provider.stream(ask(change.ask))) events.push(event)
    return { events, error: null }
  } catch (error) {
    return { events, error }
  }
}

/** A package makes a new, random id for a call that has none, or one that another call already has. */
const withStableIds = (event: ModelEvent | null) =>
  event?.kind !== 'finish'
    ? event
    : {
        ...event,
        calls: event.calls.map((call) => ({
          ...call,
          callId: call.callId.startsWith('call-') ? call.callId : 'made by the package',
        })),
      }

/** The reply's text and thinking as wholes: how it was split is not part of the result. */
export function result({ events, error }: Outcome) {
  const joined = (kind: 'text' | 'thinking') =>
    events.map((event) => (event.kind === kind ? event.text : '')).join('')
  return {
    text: joined('text'),
    thinking: joined('thinking'),
    finish: withStableIds(events.find((event) => event.kind === 'finish') ?? null),
    error,
  }
}
