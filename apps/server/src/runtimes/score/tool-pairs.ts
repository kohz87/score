import type { Entry, ModelPart, ModelRequest } from './types.ts'

// A vendor refuses a request in which a tool call has no result, or two. What is stored can be like that: a crash, a Stop
// and `reset-history` all leave calls open. So it is put right here, for every request, and never in the stored rows.

export type Message = ModelRequest['messages'][number]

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
}
/** An entry as the request builder takes it. `calls` counts for the assistant only, `results` for a tool only. */
export interface ToolEntry extends Omit<Entry, 'role'> {
  role: Entry['role'] | 'tool'
  calls?: readonly StoredCall[]
  results?: readonly StoredResult[]
}

export const MAYBE_RAN = 'Score restarted; whether this finished is unknown'
export const NEVER_RAN = 'This never ran'

/**
 * The messages of these entries, with the roles taking turns. Right after a message with calls comes one `tool` message with
 * one result per call, in the order of the calls. Ids are `c<step>_<call>`, counted in this request: another vendor may refuse
 * the id of the one that made the call.
 */
export function pairTools(entries: readonly ToolEntry[]): Message[] {
  const messages: Message[] = []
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
    if (calls.length === 0 || entry.text.trim() !== '') addText(message.parts, entry.text)
    if (calls.length === 0) continue

    step += 1
    const stored = resultsAfter(entries, at)
    const results: ModelPart[] = []
    for (const [index, { callId, name, args, started }] of calls.entries()) {
      const id = `c${step}_${index + 1}`
      message.parts.push({ kind: 'tool_call', callId: id, name, args })
      // Two calls with one id were run in order, so their results were stored in order.
      const { ok, text } = stored.get(callId)?.shift() ?? {
        ok: false,
        text: started ? MAYBE_RAN : NEVER_RAN,
      }
      results.push({ kind: 'tool_result', callId: id, ok, text })
    }
    messages.push({ role: 'tool', parts: results })
  }
  return messages
}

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

/** The input of a turn that got no answer is joined with the next one. */
function addText(parts: ModelPart[], text: string): void {
  const last = parts.at(-1)
  if (last?.kind === 'text') last.text += `\n\n${text}`
  else parts.push({ kind: 'text', text })
}
