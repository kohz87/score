import { mailReply } from './fake-mail-words.ts'
import { setTimeout as wait } from 'node:timers/promises'
import { appReply } from './fake-app-words.ts'
import { boardReply } from './fake-board-words.ts'
import { browserReply } from './fake-browser-words.ts'
import { FAKE_CODE, FAKE_PAGE } from './fake-page.ts'
import { homeReply, tellReply } from './fake-home-words.ts'
import { lookReply } from './fake-look-words.ts'
import { taskReply } from './fake-task-tools.ts'
import { madeUpSearch } from './fake-search.ts'
import { LAST_HANDOFF, toolReply, toolWord } from './fake-tools.ts'
import type { SearchReply, SearchRequest } from './search-types.ts'
import {
  LIMITS,
  ModelError,
  type Clock,
  type ModelErrorCode,
  type ModelEvent,
  type ModelOption,
  type ModelProvider,
  type ModelRequest,
  type ToolCall,
  type Usage,
} from './types.ts'

/**
 * One step of a scripted reply. `cut` is a stream that broke off, as an adapter reports it. A script that just ends without
 * a `finish` event ends the stream the same way, for tests of a reader that must not take that as good.
 */
export type FakeStep =
  | { event: ModelEvent }
  | { wait: number }
  | { fail: ModelErrorCode; retryAfterMs?: number }
  | { cut: true }
  | { hang: true }

/** The n-th request (from 1) plays the n-th script, or whatever the function answers for it. */
export type FakeScripts =
  readonly (readonly FakeStep[])[] | ((request: ModelRequest, n: number) => readonly FakeStep[])

/** The status a vendor would answer with when it refuses before any reply. */
const STATUS: Partial<Record<ModelErrorCode, number>> = {
  rate_limit: 429,
  overloaded: 503,
  model_unavailable: 404,
  context_full: 400,
  auth: 401,
  bad_request: 400,
}
const USAGE: Usage = {
  input: 120,
  cachedInput: 0,
  cacheWrite: 0,
  output: 24,
  reasoning: 0,
  reportedUsd: null,
}
const MODELS: ModelOption[] = [
  { model: 'fake-large', label: 'Fake large', contextTokens: 200_000 },
  { model: 'fake-small', label: 'Fake small', contextTokens: 8_000 },
]

/** A provider without a network. Without scripts it is the one of fake mode, steered by words in the message. */
export class FakeProvider implements ModelProvider {
  /** Every request, as it was when it was made. */
  readonly requests: ModelRequest[] = []
  private readonly scripts: FakeScripts
  private readonly sleep: Clock['sleep']

  constructor(
    scripts: FakeScripts = (request, n) => replyTo(request, n),
    options: { sleep?: Clock['sleep'] } = {},
  ) {
    this.scripts = scripts
    this.sleep = options.sleep ?? realSleep
  }

  async *stream(req: ModelRequest): AsyncGenerator<ModelEvent> {
    // The caller may go on using its message list; the signal can't be cloned.
    const { signal, ...rest } = req
    this.requests.push({ ...structuredClone(rest), signal })
    const n = this.requests.length
    const script = typeof this.scripts === 'function' ? this.scripts(req, n) : this.scripts[n - 1]
    if (!script) throw new Error(`FakeProvider has no script for request ${n}`)
    let answered = false
    for (const step of script) {
      signal.throwIfAborted()
      if ('event' in step) {
        answered = true
        yield step.event
      } else if ('wait' in step) await this.sleep(step.wait, signal)
      else if ('hang' in step) await untilAborted(signal)
      else if ('cut' in step) throw new ModelError('incomplete')
      else
        throw new ModelError(step.fail, {
          // Once a reply has begun its status was 200: an error then comes inside the stream.
          status: answered ? null : (STATUS[step.fail] ?? null),
          retryAfterMs: step.retryAfterMs ?? null,
        })
    }
    signal.throwIfAborted()
  }

  async listModels(signal: AbortSignal): Promise<ModelOption[]> {
    signal.throwIfAborted()
    return structuredClone(MODELS)
  }

  search(req: SearchRequest): Promise<SearchReply> {
    req.signal.throwIfAborted()
    return Promise.resolve(madeUpSearch(req))
  }
}

/** How often the loop asks one model. */
const TRIES = LIMITS.retryWaitsMs.length + 1

export const say = (text: string): FakeStep => ({ event: { kind: 'text', text } })
export const finish = (usage: Usage | null = USAGE): FakeStep => ({
  event: { kind: 'finish', reason: 'stop', calls: [], usage, state: null },
})

/**
 * The providers of fake mode. Tries count per message and over all of them, so `[fake:rate-limit]` fails once each time it is
 * sent, and `[fake:busy]` gets through at the first fallback, whichever provider that is.
 */
export function fakeModeProviders(team?: TeamReplies): (row: { id: string }) => FakeProvider {
  const tries = new Map<string, number>()
  const scripts = (request: ModelRequest, first?: TeamReplies['first']) => {
    const input = lastInput(request)
    const n = (tries.get(input) ?? 0) + 1
    const script = first?.(request, input) ?? replyTo(request, n)
    if (script.some((step) => 'fail' in step)) tries.set(input, n)
    else tries.delete(input)
    return script
  }
  return ({ id }) =>
    team?.providerId === id
      ? new FakeProvider((request) => scripts(request, team.first), { sleep: team.sleep })
      : new FakeProvider((request) => scripts(request))
}

/** The example team's own answers, for the provider that only it has. */
export interface TeamReplies {
  providerId: string
  /** Asked before the words below (`fake/replies.ts`). Null: it is one of those. */
  first(this: void, request: ModelRequest, input: string): readonly FakeStep[] | null
  /** Waits in a reply go by this, for `SCORE_FAKE_SPEED`. */
  sleep: Clock['sleep']
}

/** Between two agents that hand over for ever, so that a person can follow, and press Stop. */
const HANDOFF_MS = 400

/** How the system text of a request for a summary begins (`compact.ts`). */
const SUMMARY_TASK = 'The earlier part of a conversation of yours'

/** What fake mode answers to a whole request. */
function replyTo(request: ModelRequest, n: number): FakeStep[] {
  const input = lastInput(request)
  // The text to sum up quotes earlier messages, `[fake:…]` words too.
  if (request.system.startsWith(SUMMARY_TASK))
    return [say('A made-up summary of the earlier part.'), finish(USAGE)]
  // As a vendor whose window is smaller than Score knows: the loop makes room and asks again.
  if (/\[fake:full\][^[]*$/.test(input) && n === 1) return [{ fail: 'context_full' }]
  const word = toolWord(input, request)
  const reply =
    lookReply(input, request) ??
    mailReply(input, request) ??
    appReply(input, request) ??
    homeReply(input, request) ??
    tellReply(input, request) ??
    taskReply(input, request) ??
    browserReply(input, request) ??
    boardReply(input, request) ??
    (word === null ? null : toolReply(word, input, request))
  if (reply === null) return scriptFor(input, n)
  if ('say' in reply)
    return [
      ...(reply.say === LAST_HANDOFF ? [{ wait: HANDOFF_MS }] : []),
      ...[say(reply.say), finish(USAGE)],
    ]
  return [
    ...(word === 'handoff' ? [{ wait: HANDOFF_MS }] : []),
    say('I use a tool for that.'),
    callTools(request, reply.call),
  ]
}

/** The end of a step that uses tools. */
export function callTools(request: ModelRequest, wanted: readonly Omit<ToolCall, 'callId'>[]) {
  // Another id for each step, as vendors give them.
  const calls = wanted.map((call, i) => ({
    ...call,
    callId: `fake-${request.messages.length}-${i + 1}`,
  }))
  const event = { kind: 'finish', reason: 'tool_calls', calls, usage: USAGE, state: null } as const
  return { event } satisfies FakeStep
}

/**
 * What fake mode answers without tools. The last `[fake:…]` word counts, because the input also quotes earlier messages. `n` is the
 * number of this try: a rate limit lets the second one through, a busy model none of its three.
 */
export function scriptFor(input: string, n = 1): FakeStep[] {
  const word = [
    ...input.matchAll(/\[fake:(slow|slow-cut|cut|rate-limit|busy|no-usage|page|code|echo)\]/g),
  ].at(-1)?.[1]
  if (word === 'slow-cut')
    return [
      ...Array.from({ length: 6 }, () => [say('Some of it. '), { wait: 500 }]).flat(),
      { cut: true },
    ]
  if (word === 'slow')
    return [
      ...Array.from({ length: 20 }, (_, i) => [say(`Part ${i + 1}. `), { wait: 500 }]).flat(),
      finish(USAGE),
    ]
  // In two parts, so that the code is seen half written.
  if (word === 'page') {
    const half = FAKE_PAGE.length / 2
    return [
      say(FAKE_PAGE.slice(0, half)),
      { wait: 1500 },
      say(FAKE_PAGE.slice(half)),
      finish(USAGE),
    ]
  }
  // What follows the word, in two parts as well: for a test that wants a reply of its own.
  if (word === 'echo') {
    const text = input.slice(input.lastIndexOf('[fake:echo]') + '[fake:echo]'.length).trim()
    const half = Math.ceil(text.length / 2)
    return [say(text.slice(0, half)), { wait: 1500 }, say(text.slice(half)), finish(USAGE)]
  }
  // Six lines at a time, so that long code is seen while it grows.
  if (word === 'code')
    return [
      ...(FAKE_CODE.match(/(?:.*\n){1,6}|.+$/g) ?? []).flatMap((part) => [
        say(part),
        { wait: 250 },
      ]),
      finish(USAGE),
    ]
  if (word === 'cut') return [say('This reply breaks off in the'), { cut: true }]
  if ((word === 'rate-limit' && n === 1) || (word === 'busy' && n <= TRIES))
    return [{ fail: 'rate_limit', retryAfterMs: 1000 }]
  return [
    say('This is a made-up reply. '),
    say('No model was asked.'),
    finish(word === 'no-usage' ? null : USAGE),
  ]
}

function lastInput(request: ModelRequest): string {
  // A picture of a tool comes as a message of the user, too.
  const last = request.messages.findLast(
    ({ role, parts }) => role === 'user' && parts.some((part) => part.kind === 'text'),
  )
  return (last?.parts ?? []).map((part) => (part.kind === 'text' ? part.text : '')).join('\n')
}

async function realSleep(ms: number, signal: AbortSignal): Promise<void> {
  try {
    await wait(ms, undefined, { signal })
  } catch (error) {
    // Node throws an AbortError of its own; the caller expects the reason it gave.
    signal.throwIfAborted()
    throw error
  }
}

function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason)
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
}
