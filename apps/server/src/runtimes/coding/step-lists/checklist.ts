import { stepChecklists } from '@score/contract'
import type { Said } from '../../../domain/work-status/step-list.ts'

// The steps that Codex writes into its messages (decision 260). The page finds the same lists by the same rules (`stepChecklists`).

/** A longer message is no place to look for a few steps. */
const MOST_CHARS = 32_000

/** As the words stand on the card: without their number and Markdown's signs. */
const words = (text: string) =>
  text
    .replace(/^\d{1,3}[.)] +/, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')

/** The agent's own steps in one of its messages, the last ones when it wrote them twice; null: none. */
export function checklistIn(message: string): Said[] | null {
  if (message.length > MOST_CHARS) return null
  const list = stepChecklists(message).at(-1)
  if (!list) return null
  return list.items.map(({ text, isDone }) => ({
    text: words(text),
    state: isDone ? 'done' : 'to_do',
  }))
}
