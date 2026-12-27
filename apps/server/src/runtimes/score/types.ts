import type { ModelProviderKind, ProviderModel, SessionSize } from '@score/contract'
import type { JSONSchema7 } from 'json-schema'
import type { HeldPictures, PersonPicture } from './picture-rules.ts'
import type { SearchReply, SearchRequest } from './search-types.ts'
import { MAX_STEPS } from './tools/limits.ts'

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
  /** Only a kind that can search the web has it. One request; it throws as `stream` does. */
  search?(req: SearchRequest): Promise<SearchReply>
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
  | 'step_limit'
  | 'not_allowed'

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
  /** It takes pictures. Left out: nobody knows, so it gets none. */
  pictures?: boolean
  /** What its vendor takes of them. Left out: as an unknown server. */
  kind?: ProviderKind | undefined
}

export interface StoredCall {
  callId: string
  name: string
  args: unknown
  /** Whether `score_tool_runs` has a row for it: the tool was started, however that ended. */
  started: boolean
}
export interface StoredResult {
  callId: string
  ok: boolean
  /** After `toolText`. */
  text: string
  /** The id of a picture in the media store. */
  picture?: string
}
/** `calls` counts for the assistant only, `results` for a tool only. */
export interface Entry {
  seq: number
  turnId: string
  role: 'user' | 'assistant' | 'tool'
  text: string
  calls?: readonly StoredCall[]
  results?: readonly StoredResult[]
  /** Of the person's messages; for the user only. */
  pictures?: readonly PersonPicture[]
  /** Only the summary of the earlier part has it: how many turns it stands for. It is no turn itself. */
  standsFor?: number
}

export interface History {
  entries: Entry[]
  olderTurns: number
  /** The first entry of the newest turn whose summary failed since the last one was stored. */
  failedAt?: number
}
export interface NewSummary {
  text: string
  /** The last entry it stands for. */
  coversTo: number
  /** What the model gets of the earlier turns without it and with it. */
  before: SessionSize
  after: SessionSize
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
  /** Where the tools work, and its AGENTS.md: for the system text. */
  workspace?: { network: boolean } | null
  rules?: { text: string | null; problem: string | null } | null
  /** It has connectors' tools that ask the person. */
  asksAtOnce?: boolean
  /** The sections of that name in the system text (`home`: "Main agent"); empty or missing: no section. */
  home?: string
  skills?: string
  memory?: string
  helpers?: string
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
  /** The same without a limit, for a summary. */
  wholeHistory(): Promise<Entry[]>
  /** The person's pictures of these turns as they are now: a message may be deleted while a turn works. Left out: none. */
  pictures?(turnIds: readonly string[]): Promise<ReadonlyMap<string, readonly PersonPicture[]>>
  /** What this model refused in the turn's session, or had no room for. Left out: nothing. */
  heldPictures?(target: ModelTarget): Promise<HeldPictures>
  /** Writes the `started` row and answers its number. */
  beginCall(target: ModelTarget, purpose?: 'turn' | 'compact' | 'search'): Promise<number>
  endCall(
    n: number,
    end: { outcome: 'rejected' | 'failed' | 'cancelled'; code: ModelErrorCode | null },
  ): Promise<void>
  /**
   * The `ok` row, the entry with the calls the model asked for, and the run's totals. `held`: pictures it answered without, because
   * it had refused them or had no room for them.
   */
  commitStep(
    n: number,
    step: {
      text: string
      usage: Usage | null
      calls?: readonly ToolCall[]
      held?: HeldPictures
    },
  ): Promise<void>
  /** False when it can't count any more, such as after a rewind: then nothing was stored. */
  saveSummary(summary: NewSummary): Promise<boolean>
  show(delta: string): Promise<void>
  think(delta: string): Promise<void>
  /** Before each call. A helper may wait here for the call of another; both callers look at `signal` right after it. */
  spend(signal: AbortSignal): Promise<'ok' | 'over' | 'unknown'>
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

/** The calls of one reply. `n` is the number of the model call that asked for them. */
export interface ToolStep {
  n: number
  text: string
  calls: readonly ToolCall[]
  signal: AbortSignal
  /** Told when a call begins to wait for the person and when that is over: this time isn't working time. */
  waiting(this: void, on: boolean): void
}
export interface StepEnd {
  end: 'done' | 'stopped' | 'not_allowed'
  /** The reply and its results as they were stored, for the next request. */
  entries: Entry[]
}
/** The tools of one request, and what runs the calls that answer it: a name means what it meant when it was sent. */
export interface OfferedTools {
  specs: ToolSpec[]
  run(step: ToolStep): Promise<StepEnd>
}
export interface TurnTools {
  /** For the model that is asked next. */
  offer(model?: Pick<ModelTarget, 'pictures'>): OfferedTools
}

export interface TurnPlace {
  give(this: void): void
  /** Resolves when the turn has a place again; rejects when the signal ends the wait. */
  again(this: void, signal: AbortSignal): Promise<void>
}

export type RunTurn = (
  spec: TurnSpec,
  deps: {
    provider: ProviderFor
    store: TurnStore
    clock: Clock
    tools?: TurnTools | null
    /** The turn's place among those that work at once, for a tool that waits for the person inside. */
    place?: TurnPlace
  },
) => Promise<TurnEnd>

export type CallCost =
  { kind: 'reported' | 'estimated'; usd: number; priceVersion: number | null } | { kind: 'unknown' }
export type PriceCall = (call: {
  providerId: string
  model: string
  usage: Usage | null
  /** Web searches the provider made in it: each has a fee. */
  searches?: number
}) => CallCost

/** What stands between the texts of two steps in the chat. */
export const STEP_GAP = '\n\n'

/** The limits of RT-runtime.md 3.2 that a turn without tools has; those of tools are in `tools/limits.ts`. */
export const LIMITS = {
  turnMs: 30 * 60_000,
  /** Model calls in one turn, every try counted. */
  turnCalls: MAX_STEPS,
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
