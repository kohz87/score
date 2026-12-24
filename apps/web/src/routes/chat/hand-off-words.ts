import type { AgentSummary } from '@score/contract'
import type { ToolPart } from './message-item-types.ts'

// The steps by which agents hand work on, in words (RT.U3-18). The server keeps only the beginning of what a step was asked, so
// its JSON may be cut anywhere.

/** An agent's name; one that isn't known by what was written. */
export type NameOf = (agentId: string) => string
export const nameIn =
  (agents: readonly AgentSummary[]): NameOf =>
  (agentId) =>
    agents.find((agent) => agent.id === agentId)?.name || agentId

type Says = { verb: string; field: string; to?: (name: string) => string; without?: string }
const TOOLS: Readonly<Record<string, Says>> = {
  score_ask: { verb: 'Asked', field: 'question', to: (name) => name },
  score_handoff: { verb: 'Handed', field: 'note', to: (name) => `to ${name}` },
  score_review: { verb: 'Asked', field: 'note', to: (name) => `${name} to review` },
  score_approve: { verb: 'Approved', field: 'note' },
  score_send_back: { verb: 'Sent', field: 'note', without: 'back' },
  score_reply: { verb: 'Answered', field: 'text' },
}

/** The text of a field of a JSON object that may be cut. A quote inside a text is escaped, so it can't pass for a field. */
function fieldOf(json: string, name: string): string | null {
  const found = new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`, 's').exec(json)?.[1]
  if (found === undefined) return null
  try {
    // The cut may have gone through an escape, which `.` above took for a whole one.
    return JSON.parse(`"${found.replace(/(?<!\\)((?:\\\\)*)\\u[0-9a-f]{0,3}$/i, '$1')}"`) as string
  } catch {
    return null
  }
}

export interface HandOffWords {
  verb: string
  /** "Mira: What do you find?" */
  target: string
  /** The same with everything that was kept of the text. */
  whole: string
}

/** Null when the step hands nothing on, or nothing of it can be read. */
export function handOffWords(
  part: Pick<ToolPart, 'tool' | 'args'>,
  nameOf: NameOf,
): HandOffWords | null {
  const tool = part.tool.split('__').at(-1)!
  const says = Object.hasOwn(TOOLS, tool) ? TOOLS[tool]! : null
  if (!says) return null
  const text = fieldOf(part.args, says.field)?.trim() ?? ''
  const id = says.to ? fieldOf(part.args, 'to') : null
  const who = id !== null && id !== '' ? says.to!(nameOf(id)) : (says.without ?? '')
  if (who === '' && text === '') return null
  const line = (words: string) => [who, words].filter(Boolean).join(': ')
  return { verb: says.verb, target: line(text.split('\n')[0]!.trim()), whole: line(text) }
}
