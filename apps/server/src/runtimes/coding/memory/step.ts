import { REMEMBER_TOOL } from '../../score/tools/names.ts'
import { FORGET_TOOL, RECALL_TOOL } from '../../score/tools/memory-work.ts'
import { noteText } from '../../../domain/score-agents/memory-rows.ts'
import { factOf, holdsKey } from '../../../knowledge/memory/lines.ts'
import { MEMORY_SERVER } from './types.ts'

// How a call of these tools stands in the chat, in the log and in the database. Every engine's `memory` is a tool that brings no words
// from outside (`outside_steps`, migration 0154).

export const MEMORY_STEP = 'memory'
export const REMEMBERS = 'Remembers: '
export const FORGETS = 'Forgets: '
const RECALLS = 'Looks in its notes for: '
/** No text of a call that is longer is noted. */
const MOST = 10_000

/** On one line, as it is kept. A key isn't repeated, in no form. */
function shown(text: unknown): string {
  if (typeof text !== 'string') return '…'
  const start = text.slice(0, MOST)
  return holdsKey(start) ? '[a key was left out]' : factOf(noteText(start)) || '…'
}

/** `tool`: as Claude Code names it. Null: it isn't one of these. */
export function memoryStep(
  tool: string,
  input: unknown,
): { tool: typeof MEMORY_STEP; preview: string } | null {
  const prefix = `mcp__${MEMORY_SERVER}__`
  if (!tool.startsWith(prefix)) return null
  const { text, note } = (input ?? {}) as { text?: unknown; note?: unknown }
  const say = (preview: string) => ({ tool: MEMORY_STEP, preview }) as const
  switch (tool.slice(prefix.length)) {
    case REMEMBER_TOOL:
      return say(REMEMBERS + shown(text))
    case FORGET_TOOL:
      return say(FORGETS + shown(text))
    case RECALL_TOOL:
      return say(RECALLS + shown(note))
    default:
      return null
  }
}
/** As Claude Code names them, for its list of tools that ask nobody. */
export const memoryToolNames: readonly string[] = [REMEMBER_TOOL, FORGET_TOOL, RECALL_TOOL].map(
  (name) => `mcp__${MEMORY_SERVER}__${name}`,
)
export const memoryStepOf = (name: string, input: unknown) =>
  memoryStep(`mcp__${MEMORY_SERVER}__${name}`, input)
