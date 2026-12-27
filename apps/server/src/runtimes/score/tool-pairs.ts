import { pictureNote, pictureWasHere, type Fates, type HeldPictures } from './picture-rules.ts'
import type { Entry, ModelPart, ModelRequest, StoredResult } from './types.ts'

// A vendor refuses a request in which a tool call has no result, or two. What is stored can be like that: a crash, a Stop
// and `reset-history` all leave calls open. So it is put right here, for every request, and never in the stored rows.

export type Message = ModelRequest['messages'][number]

/** An entry as the request builder takes it. */
export type ToolEntry = Entry
export type { StoredCall, StoredResult } from './types.ts'

export const MAYBE_RAN = 'Score restarted; whether this finished is unknown'
export const NEVER_RAN = 'This never ran'

/** The last line of a result with a picture. A vendor may take none inside a result, so it comes as the user's next message. */
export const PICTURE_FOLLOWS = 'The picture follows.'
const NO_PICTURE = '[picture]'
/** Only the newest go with a request: each costs as much as a page of text. */
const MAX_PICTURES = 3

/** The result as text, without its picture. */
const withoutPicture = ({ text, picture }: StoredResult): string =>
  picture !== undefined && text.endsWith(PICTURE_FOLLOWS)
    ? text.slice(0, -PICTURE_FOLLOWS.length) + NO_PICTURE
    : text
/** The least a request counts for a result. */
export const resultBytes = (result: StoredResult): number =>
  Buffer.byteLength(withoutPicture(result))

/**
 * The messages of these entries, with the roles taking turns. Right after a message with calls comes one `tool` message with
 * one result per call, in the order of the calls. Ids are `c<step>_<call>`, counted in this request: another vendor may refuse
 * the id of the one that made the call. `pictures`: the model takes them; the newest 3 come right after their results.
 * `held`: but none of these. `fates`: which of the person's pictures go (`fatesOf`), right after the words of their message; left
 * out: it only says that they were there.
 */
export function pairTools(
  entries: readonly ToolEntry[],
  {
    pictures = false,
    fates,
    held,
  }: {
    pictures?: boolean | undefined
    fates?: Fates<ToolEntry> | undefined
    held?: HeldPictures | undefined
  } = {},
): Message[] {
  const messages: Message[] = []
  const shown = pictures ? newestPictures(entries, held) : new Set<StoredResult>()
  let step = 0
  for (const [at, entry] of entries.entries()) {
    // Read together with its calls; anywhere else it answers nothing.
    if (entry.role === 'tool') continue
    const calls = entry.role === 'assistant' ? (entry.calls ?? []) : []
    let message = messages.at(-1)
    if (message?.role !== entry.role) {
      message = { role: entry.role, parts: [] }
      messages.push(message)
    }
    // Some vendors refuse blank text, and a call may come without a word.
    if (entry.pictures?.length) addPictures(message.parts, entry, fates)
    else if (calls.length === 0 || entry.text.trim() !== '') addText(message.parts, entry.text)
    if (calls.length === 0) continue

    step += 1
    const stored = resultsAfter(entries, at)
    const results: ModelPart[] = []
    const seen: ModelPart[] = []
    for (const [index, { callId, name, args, started }] of calls.entries()) {
      const id = `c${step}_${index + 1}`
      message.parts.push({ kind: 'tool_call', callId: id, name, args })
      // Two calls with one id were run in order, so their results were stored in order.
      const result: StoredResult = stored.get(callId)?.shift() ?? {
        ...{ callId, ok: false },
        text: started ? MAYBE_RAN : NEVER_RAN,
      }
      const { ok, picture } = result
      const goes = picture !== undefined && shown.has(result)
      results.push({
        ...{ kind: 'tool_result', callId: id, ok },
        text: goes ? result.text : withoutPicture(result),
      })
      if (goes) seen.push({ kind: 'image', mediaId: picture })
    }
    messages.push({ role: 'tool', parts: results })
    if (seen.length > 0) messages.push({ role: 'user', parts: seen })
  }
  return messages
}

const newestPictures = (
  entries: readonly ToolEntry[],
  held: HeldPictures = new Map(),
): ReadonlySet<StoredResult> =>
  new Set(
    entries
      .flatMap(({ role, results = [] }) => (role === 'tool' ? results : []))
      .filter(({ picture }) => picture !== undefined)
      .slice(-MAX_PICTURES)
      .filter(({ picture = '' }) => !held.has(picture)),
  )

/** The results stored right after the calls at `at`, by the id they name. */
function resultsAfter(entries: readonly ToolEntry[], at: number): Map<string, StoredResult[]> {
  const found = new Map<string, StoredResult[]>()
  for (let next = at + 1; next < entries.length; next += 1) {
    const { role, turnId, results = [] } = entries[next]!
    if (role !== 'tool' || turnId !== entries[at]!.turnId) break
    for (const result of results) {
      const same = found.get(result.callId)
      if (same) same.push(result)
      else found.set(result.callId, [result])
    }
  }
  return found
}

/** The words of a message, a line about its pictures, and those that go. */
function addPictures(
  parts: ModelPart[],
  entry: ToolEntry,
  fates: Fates<ToolEntry> | undefined,
): void {
  const { pictures = [], text } = entry
  const own = fates?.get(entry) ?? []
  const note = fates ? pictureNote(own) : pictureWasHere(pictures.length)
  addText(parts, [text, note].filter((words) => words.trim() !== '').join('\n\n'))
  for (const [index, { mediaId }] of pictures.entries())
    if (own[index] === 'sent') parts.push({ kind: 'image', mediaId })
}

/** The input of a turn that got no answer is joined with the next one. */
function addText(parts: ModelPart[], text: string): void {
  const last = parts.at(-1)
  if (last?.kind === 'text') last.text += `\n\n${text}`
  else parts.push({ kind: 'text', text })
}
