import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4FinishReason,
  LanguageModelV4StreamPart,
  LanguageModelV4ToolCall,
} from '@ai-sdk/provider'
import { ModelError, type ModelEvent, type ToolCall, type Usage } from '../types.ts'
import { toModelError } from './errors.ts'
import type { KindAdapter } from './kind.ts'
import type { Wire } from './wire.ts'

type FinishPart = Extract<LanguageModelV4StreamPart, { type: 'finish' }>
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
    const openCalls = new Set<string>()
    let said = false
    for (;;) {
      const { done, value: part } = await orStop(reader.read())
      signal.throwIfAborted()
      if (done) throw new ModelError('incomplete')
      switch (part.type) {
        case 'text-delta':
        case 'reasoning-delta':
          if (part.delta === '') break
          said = true
          yield { kind: part.type === 'text-delta' ? 'text' : 'thinking', text: part.delta }
          break
        // A call the vendor runs itself is never asked for; it isn't one for Score.
        case 'tool-input-start':
          if (!part.providerExecuted) openCalls.add(part.id)
          break
        case 'tool-call':
          if (part.providerExecuted) break
          openCalls.delete(part.toolCallId)
          calls.push(part)
          break
        case 'error':
          throw toModelError(part.error, adapter.kind, wire.answer())
        case 'finish':
          if (adapter.doneLine && !wire.done()) throw new ModelError('incomplete')
          yield finishEvent(adapter, part, { calls, unfinished: openCalls.size > 0, said })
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
  seen: { calls: LanguageModelV4ToolCall[]; unfinished: boolean; said: boolean },
): FinishEvent {
  const reason = goodReason(part.finishReason)
  const usage = usageOf(adapter, part, seen.said)
  // Calls of a reply that was too long or refused are cut or not meant: they are left out.
  if (reason === 'length' || reason === 'refused')
    return { kind: 'finish', reason, calls: [], usage, state: null }
  if (seen.unfinished) throw new ModelError('protocol')
  const calls = seen.calls.map(toolCall)
  if (reason === 'tool_calls' && calls.length === 0) throw new ModelError('protocol')
  // Some servers say `stop` after a call.
  return {
    kind: 'finish',
    reason: calls.length > 0 ? 'tool_calls' : 'stop',
    calls,
    usage,
    state: null,
  }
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

function toolCall(call: LanguageModelV4ToolCall): ToolCall {
  try {
    return { callId: call.toolCallId, name: call.toolName, args: JSON.parse(call.input) as unknown }
  } catch {
    throw new ModelError('protocol')
  }
}
