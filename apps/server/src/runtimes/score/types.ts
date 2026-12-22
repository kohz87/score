import type { ModelProviderKind, ProviderModel } from '@score/contract'
import type { JSONSchema7 } from 'json-schema'

// The types Score's own agent runtime is built against (RT-runtime.md 3, 4 and 6). The providers, the turn loop, the engine
// and the prices are written side by side against this file: a name or a shape changes here only together with all of them.

export type ProviderKind = ModelProviderKind
export type ModelOption = ProviderModel

/** A tool as the model is told about it; `parameters` describes one object. */
export interface ToolSpec {
  name: string
  description: string
  parameters: JSONSchema7
}

/** A call the model asked for. `args` is JSON that Score parsed itself, not yet checked against the tool. */
export interface ToolCall {
  callId: string
  name: string
  args: unknown
}

/** What a vendor needs back within one tool loop. It goes only to the same provider and model, and is never stored. */
export interface OpaqueState {
  readonly providerId: string
  readonly model: string
  readonly data: unknown
}

export type ModelPart =
  | { kind: 'text'; text: string }
  | { kind: 'image'; mediaId: string }
  | { kind: 'tool_call'; callId: string; name: string; args: unknown }
  | { kind: 'tool_result'; callId: string; ok: boolean; text: string }

export interface ModelRequest {
  model: string
  system: string
  messages: { role: 'user' | 'assistant' | 'tool'; parts: ModelPart[] }[]
  tools: ToolSpec[]
  maxOutputTokens: number
  effort: string | null
  signal: AbortSignal
  /** Vendor data of this same turn. */
  replay: OpaqueState | null
}

/** Input includes cached tokens; output includes reasoning. */
export interface Usage {
  input: number
  cachedInput: number
  cacheWrite: number
  output: number
  reasoning: number
  reportedUsd: number | null
}

export type ModelEvent =
  // As it arrives.
  | { kind: 'text' | 'thinking'; text: string }
  // One of these, last, and only for a reply that ended well. Tool calls and usage exist nowhere else.
  | {
      kind: 'finish'
      reason: 'stop' | 'tool_calls' | 'length' | 'refused'
      calls: ToolCall[]
      usage: Usage | null
      state: OpaqueState | null
    }

export interface ModelProvider {
  /** Throws only `ModelError`; after an abort of `req.signal`, that signal's own reason. */
  stream(req: ModelRequest): AsyncIterable<ModelEvent>
  listModels(signal: AbortSignal): Promise<ModelOption[]>
}

export const MODEL_ERROR_CODES = [
  'rate_limit',
  'overloaded',
  'network',
  'timeout',
  'incomplete',
  'model_unavailable',
  'context_full',
  'auth',
  'no_credit',
  'bad_request',
  'refused',
  'protocol',
  'redirected',
] as const
export type ModelErrorCode = (typeof MODEL_ERROR_CODES)[number]
export type TurnErrorCode =
  | ModelErrorCode
  | 'output_limit'
  | 'turn_timeout'
  | 'spend_cap'
  | 'spend_unknown'
  | 'no_key'
  | 'provider_removed'
  | 'interrupted'

/**
 * What went wrong with one model call. It takes no message and no cause on purpose: a vendor's text can repeat part of a
 * key, so there is nowhere to put it.
 */
export class ModelError extends Error {
  override readonly name = 'ModelError'
  readonly code: ModelErrorCode
  /** The HTTP status when the vendor answered with one instead of a reply. */
  readonly status: number | null
  readonly retryAfterMs: number | null
  /** For a `timeout`: the vendor had accepted the request (status 200), so it was at work and may be paid for. */
  readonly answered: boolean
  constructor(
    code: ModelErrorCode,
    facts: { status?: number | null; retryAfterMs?: number | null; answered?: boolean } = {},
  ) {
    super(`The model call failed: ${code}`)
    this.code = code
    this.status = facts.status ?? null
    this.retryAfterMs = facts.retryAfterMs ?? null
    this.answered = facts.answered ?? false
  }
}

/** Why a turn can't go on. Like `ModelError`, it has a code and nothing a vendor said. */
export class TurnError extends Error {
  override readonly name = 'TurnError'
  readonly code: TurnErrorCode
  constructor(code: TurnErrorCode) {
    super(`The turn stopped: ${code}`)
    this.code = code
  }
}

export interface ModelTarget {
  providerId: string
  model: string
  windowTokens: number | null
}

export interface Entry {
  seq: number
  turnId: string
  role: 'user' | 'assistant'
  text: string
}

export interface History {
  entries: Entry[]
  olderTurns: number
}

export interface TurnSpec {
  runId: string
  turnId: string
  input: string
  persona: string
  instructions: string
  /** 1 to 4: the agent's model, then its fallbacks. */
  targets: ModelTarget[]
  effort: string | null
  signal: AbortSignal
}

/**
 * Every method commits before it resolves, except `show` and `think`: they may hold text for up to 100 ms, to store it with
 * what follows. Every other method that writes stores what is held first, and an error of storing it is thrown by the next call.
 */
export interface TurnStore {
  /**
   * Live entries before this turn, oldest first: the newest whole turns whose texts have at most `maxBytes` together (UTF-8),
   * and how many older turns there are. Null: all of them.
   */
  history(maxBytes: number | null): Promise<History>
  /** Writes the `started` row and answers its number. */
  beginCall(target: ModelTarget): Promise<number>
  endCall(
    n: number,
    end: { outcome: 'rejected' | 'failed' | 'cancelled'; code: ModelErrorCode | null },
  ): Promise<void>
  /** The `ok` row, the entry and the run's totals. */
  commitStep(n: number, step: { text: string; usage: Usage | null }): Promise<void>
  show(delta: string): Promise<void>
  think(delta: string): Promise<void>
  spend(): Promise<'ok' | 'over' | 'unknown'>
}

export type TurnEnd = {
  status: 'completed' | 'failed' | 'cancelled'
  code: TurnErrorCode | null
  leftOutTurns: number
}

/** Throws `TurnError('no_key' | 'provider_removed')`. */
export type ProviderFor = (providerId: string) => ModelProvider

export interface Clock {
  now(): number
  sleep(ms: number, signal: AbortSignal): Promise<void>
}

export type RunTurn = (
  spec: TurnSpec,
  deps: { provider: ProviderFor; store: TurnStore; clock: Clock },
) => Promise<TurnEnd>

export type CallCost =
  { kind: 'reported' | 'estimated'; usd: number; priceVersion: number | null } | { kind: 'unknown' }
export type PriceCall = (call: {
  providerId: string
  model: string
  usage: Usage | null
}) => CallCost

/** The limits of RT-runtime.md 3.2 that a turn without tools has. */
export const LIMITS = {
  turnMs: 30 * 60_000,
  /** Until the provider's status, connecting included: `fetch` can't time that apart. */
  answerMs: 120_000,
  /**
   * Until the first event of a reply, `answerMs` included: a model may think for minutes and say nothing. Node's `fetch`
   * itself gives up after 300 s without a byte, so a longer wait would end as a broken connection.
   */
  firstEventMs: 270_000,
  silenceMs: 90_000,
  /** UTF-8 bytes of reply text in one turn. */
  replyBytes: 1024 * 1024,
  /** Score turns at once. */
  places: 8,
  /** The wait before the second and the third try. */
  retryWaitsMs: [1000, 4000],
  retryAfterMaxMs: 60_000,
  maxOutputTokens: 8192,
  minOutputTokens: 256,
} as const
