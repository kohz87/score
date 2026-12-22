import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4FinishReason,
  LanguageModelV4StreamPart,
  LanguageModelV4ToolCall,
} from '@ai-sdk/provider'
import { canonicalJson } from '../tools/digest.ts'
import { ARGUMENTS_MAX_BYTES } from '../tools/limits.ts'
import { ModelError, type ModelEvent, type ToolCall, type Usage } from '../types.ts'
import { toModelError } from './errors.ts'
import type { KindAdapter } from './kind.ts'
import { ReplyItems, stateAfter, type Origin, type ReplyItem, type stepsOf } from './sdk-replay.ts'
import type { Wire } from './wire.ts'

type FinishPart = Extract<LanguageModelV4StreamPart, { type: 'finish' }>
/** Who answers, and what it needed back of the turn's earlier steps. */
interface Turn {
  origin: Origin
  before: ReturnType<typeof stepsOf>
}
type FinishEvent = Extract<ModelEvent, { kind: 'finish' }>

/**
 * One reply, read with the rules of RT-runtime.md 4.2. The packages end some cut streams as if nothing was wrong, so a reply
 * counts only with a finish part that says so, no error before it and, where the vendor has one, its end mark. Nothing after
 * a finish or an error is read.
 */
export async function* readReply(
  adapter: KindAdapter,
  model: LanguageModelV4,
  options: LanguageModelV4CallOptions,
  wire: Wire,
  signal: AbortSignal,
  turn: Turn,
): AsyncGenerator<ModelEvent> {
  signal.throwIfAborted()
  // Ends the request when this generator is left, however that happens: after an early error a package reads on by itself.
  const left = new AbortController()
  const stopped = Promise.withResolvers<never>()
  stopped.promise.catch(() => {})
  const onAbort = () => stopped.reject(signal.reason)
  signal.addEventListener('abort', onAbort, { once: true })
  // Raced, so that a stop also counts while a package is busy with something else.
  const orStop = <T>(work: PromiseLike<T>) => Promise.race([stopped.promise, work])

  let reader: ReadableStreamDefaultReader<LanguageModelV4StreamPart> | null = null
  try {
    const abortSignal = AbortSignal.any([signal, left.signal])
    reader = (await orStop(model.doStream({ ...options, abortSignal }))).stream.getReader()
    const calls: LanguageModelV4ToolCall[] = []
    const items = new ReplyItems()
    // Counted, not collected by id: some servers give two calls the same one.
    const openCalls = new Map<string, number>()
    const count = (id: string, by: 1 | -1) => openCalls.set(id, (openCalls.get(id) ?? 0) + by)
    let said = false
    for (;;) {
      const { done, value: part } = await orStop(reader.read())
      signal.throwIfAborted()
      if (done) throw new ModelError('incomplete')
      if (part.type !== 'tool-call' || !part.providerExecuted) items.see(part)
      switch (part.type) {
        case 'text-delta':
        case 'reasoning-delta':
          if (part.delta === '') break
          said = true
          yield { kind: part.type === 'text-delta' ? 'text' : 'thinking', text: part.delta }
          break
        // A call the vendor runs itself is never asked for; it isn't one for Score.
        case 'tool-input-start':
          if (!part.providerExecuted) count(part.id, 1)
          break
        case 'tool-call':
          if (part.providerExecuted) break
          if (openCalls.get(part.toolCallId)) count(part.toolCallId, -1)
          calls.push(part)
          break
        case 'error':
          throw toModelError(part.error, adapter.kind, wire.answer())
        case 'finish':
          if (adapter.doneLine && !wire.done()) throw new ModelError('incomplete')
          yield finishEvent(adapter, part, turn, {
            calls,
            items: items.items,
            unfinished: [...openCalls.values()].some((open) => open > 0),
            said,
          })
          return
      }
    }
  } catch (error) {
    if (signal.aborted) throw signal.reason
    throw toModelError(error, adapter.kind, wire.answer())
  } finally {
    signal.removeEventListener('abort', onAbort)
    left.abort()
    reader?.cancel().catch(() => {})
  }
}

function finishEvent(
  adapter: KindAdapter,
  part: FinishPart,
  turn: Turn,
  seen: {
    calls: LanguageModelV4ToolCall[]
    items: readonly ReplyItem[]
    unfinished: boolean
    said: boolean
  },
): FinishEvent {
  const reason = goodReason(part.finishReason)
  const usage = usageOf(adapter, part, seen.said)
  // Calls of a reply that was too long or refused are cut or not meant: they are left out.
  if (reason === 'length' || reason === 'refused')
    return { kind: 'finish', reason, calls: [], usage, state: null }
  if (seen.unfinished) throw new ModelError('protocol')
  const calls = seen.calls.map(toolCall)
  if (reason === 'tool_calls' && calls.length === 0) throw new ModelError('protocol')
  if (calls.length === 0) return { kind: 'finish', reason: 'stop', calls, usage, state: null }
  // Some servers say `stop` after a call.
  const state = stateAfter(turn.before, turn.origin, adapter, { items: seen.items, calls })
  return { kind: 'finish', reason: 'tool_calls', calls, usage, state }
}

/** Only reasons that are known to be good pass: a new word of a vendor is not a finished reply. */
function goodReason({ unified, raw }: LanguageModelV4FinishReason): FinishEvent['reason'] {
  switch (unified) {
    case 'stop':
    case 'length':
      return unified
    case 'content-filter':
      return 'refused'
    case 'tool-calls':
      return 'tool_calls'
    case 'error':
    case 'interrupted':
      throw new ModelError('incomplete')
    default:
      // `error` is OpenRouter's word for a model that broke off; without any word no reason came at all.
      throw new ModelError(raw === undefined || raw === 'error' ? 'incomplete' : 'protocol')
  }
}

function usageOf(adapter: KindAdapter, part: FinishPart, said: boolean): Usage | null {
  const raw: unknown = part.usage.raw
  const counts = adapter.counts(raw)
  if (!counts) return null
  // Nobody writes a text with no tokens: some servers fill in a 0 they don't know.
  if (said && (counts.input === 0 || counts.output === 0)) return null
  return {
    ...counts,
    reportedUsd: adapter.reportedUsd({ usage: raw, metadata: part.providerMetadata }),
  }
}

/**
 * In place of arguments that can't be read. The call stays, so that the model gets an error and can try again. It has no
 * prototype on purpose: `checkCall` refuses anything but plain objects, so not even a tool that would take these fields, such
 * as one of an MCP server, can run with them.
 */
export const UNREADABLE: unknown = Object.freeze(
  Object.assign(Object.create(null) as object, { kind: 'unreadable' }),
)

const toolCall = ({ toolCallId, toolName, input }: LanguageModelV4ToolCall): ToolCall => ({
  callId: toolCallId,
  name: toolName,
  args: parsedArguments(input),
})

/** Never repaired: arguments that were cut must not become a shorter command. */
function parsedArguments(input: string): unknown {
  if (Buffer.byteLength(input) > ARGUMENTS_MAX_BYTES) return UNREADABLE
  // How some models call a tool that needs nothing; two of the packages say `{}` for it by themselves. `checkCall` refuses
  // it for a tool that does need something.
  if (input.trim() === '') return {}
  try {
    const args = JSON.parse(input) as unknown
    if (typeof args !== 'object' || args === null || Array.isArray(args)) return UNREADABLE
    // What this can't write, thousands of levels for one, the gate refuses and the next request couldn't hold.
    canonicalJson(args)
    return args
  } catch {
    return UNREADABLE
  }
}
