import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
  SharedV4ProviderOptions,
} from '@ai-sdk/provider'
import { redactKeys } from '../../../redact-keys.ts'
import { modelName } from '../tools/names.ts'
import { ModelError, type ModelPart, type ModelRequest } from '../types.ts'
import { effortsOf } from './efforts.ts'
import type { KindAdapter } from './kind.ts'
import { belongsTo, stepsOf, type ReplyItem } from './sdk-replay.ts'

export const IMAGE_NOT_SHOWN = '[image not shown to this model]'

/** Reads a picture of the media store; null when it isn't there any more. */
export type ReadPicture = (mediaId: string) => { bytes: Uint8Array; contentType: string } | null

type Assistant = Extract<LanguageModelV4Prompt[number], { role: 'assistant' }>['content']
type Results = Extract<LanguageModelV4Prompt[number], { role: 'tool' }>['content']

/**
 * A `ModelRequest` as the packages take it. The signal is added where the reply is read. `tools` holds functions of Score
 * only, never one the vendor runs itself, and how tools are chosen is left to the vendor.
 */
export function toCallOptions(
  req: Omit<ModelRequest, 'signal'>,
  adapter: Pick<KindAdapter, 'kind' | 'options'>,
  providerId: string,
  readPicture: ReadPicture = () => null,
): LanguageModelV4CallOptions {
  const prompt: LanguageModelV4Prompt = []
  if (req.system !== '') prompt.push({ role: 'system', content: req.system })
  const replayed = replayFor(req, providerId)
  /** The calls of the message before, which a `tool` message answers. */
  let asked = new Map<string, string>()
  for (const message of req.messages) {
    const { role, parts } = message
    if (role === 'tool') {
      prompt.push({ role, content: resultsOf(parts, asked) })
      asked = new Map()
      continue
    }
    if (asked.size > 0) throw new ModelError('bad_request')
    if (role === 'user') {
      prompt.push({ role, content: parts.map((part) => userPart(part, readPicture)) })
      continue
    }
    for (const part of parts)
      if (part.kind === 'tool_call') asked.set(part.callId, modelName(part.name))
    prompt.push({ role, content: assistantOf(parts, replayed.get(message)) })
  }
  if (asked.size > 0) throw new ModelError('bad_request')
  // A level this model doesn't take is not sent: its vendor would refuse the request.
  // `none` is no level but the wish for no thinking: OpenAI's adapter then doesn't ask for the thoughts either.
  const known =
    req.effort !== null &&
    (effortsOf(adapter.kind, req.model).includes(req.effort) ||
      (req.effort === 'none' && adapter.kind === 'openai'))
  return {
    prompt,
    maxOutputTokens: req.maxOutputTokens,
    providerOptions: adapter.options(known ? req.effort : null, req.model),
    ...(req.tools.length > 0 && {
      tools: req.tools.map(({ name, description, parameters }) => ({
        type: 'function' as const,
        name,
        description,
        inputSchema: parameters,
      })),
    }),
  }
}

type User = Extract<LanguageModelV4Prompt[number], { role: 'user' }>['content'][number]
function userPart(part: ModelPart, readPicture: ReadPicture): User {
  const picture = part.kind === 'image' ? readPicture(part.mediaId) : null
  if (!picture?.contentType.startsWith('image/')) return { type: 'text', text: textOf(part) }
  const { bytes: data, contentType: mediaType } = picture
  return { type: 'file', mediaType, data: { type: 'data', data } }
}

type Message = ModelRequest['messages'][number]

/** The vendor's data per message. The steps of a turn are its last ones, so both are counted from the end. */
function replayFor(
  { replay, model, messages }: Omit<ModelRequest, 'signal'>,
  providerId: string,
): Map<Message, readonly ReplyItem[]> {
  const found = new Map<Message, readonly ReplyItem[]>()
  const steps = [...stepsOf(replay, { providerId, model })]
  const withCalls = messages.filter(({ parts }) => parts.some((part) => part.kind === 'tool_call'))
  while (steps.length > 0 && withCalls.length > 0) {
    const step = steps.pop()!
    const message = withCalls.pop()!
    if (belongsTo(step, message.parts)) found.set(message, step.items)
  }
  return found
}

function assistantOf(parts: readonly ModelPart[], items?: readonly ReplyItem[]): Assistant {
  if (!items) return parts.map((part) => (part.kind === 'tool_call' ? callOf(part) : said(part)))
  const calls = parts.filter((part) => part.kind === 'tool_call')
  const content: Assistant = []
  for (const { type, text, metadata } of items) {
    const providerOptions = metadata as SharedV4ProviderOptions | undefined
    const more = providerOptions && { providerOptions }
    // The call as it was stored, with an id of Score: of the vendor's own only the data goes back.
    if (type === 'call') content.push({ ...callOf(calls.shift()!), ...more })
    else if (type === 'reasoning' || more || text.trim() !== '')
      content.push({ type, text, ...more })
  }
  return content
}

const said = (part: ModelPart) => ({ type: 'text' as const, text: textOf(part) })

const callOf = ({ callId, name, args }: Extract<ModelPart, { kind: 'tool_call' }>) => ({
  type: 'tool-call' as const,
  toolCallId: callId,
  // The model may have made a name up, and a vendor refuses a request that repeats one it wouldn't allow.
  toolName: modelName(name),
  input: args,
})

/** One result for each call of the message before, in order: a vendor refuses anything else, or worse, guesses. */
function resultsOf(parts: readonly ModelPart[], asked: ReadonlyMap<string, string>): Results {
  const ids = [...asked.keys()]
  if (ids.length === 0 || parts.length !== ids.length) throw new ModelError('bad_request')
  return parts.map((part, index) => {
    if (part.kind !== 'tool_result' || part.callId !== ids[index])
      throw new ModelError('bad_request')
    // Once more at the door: a key that was added after the result was stored must not leave either.
    const value = redactKeys(part.text)
    return {
      type: 'tool-result',
      toolCallId: part.callId,
      toolName: asked.get(part.callId)!,
      output: { type: part.ok ? 'text' : 'error-text', value },
    }
  })
}

function textOf(part: ModelPart): string {
  if (part.kind === 'text') return part.text
  if (part.kind === 'image') return IMAGE_NOT_SHOWN
  throw new ModelError('bad_request')
}
