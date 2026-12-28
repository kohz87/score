import { GOAL_LINE_MAX, GOAL_LINES_MAX, GOAL_TEXT_MAX, type GoalOrders } from '@score/contract'
import { z } from 'zod'

// "Draft it for me": an agent's answer, read strictly. Two fields, words only. It can't put anybody on the list, choose a
// command, a screen or an end, and it starts nothing: the person reads the card and presses Start.

const AnswerSchema = z.object({ goal: z.string(), doneWhen: z.array(z.string()).default([]) })
export interface Draft {
  text: string
  lines: string[]
}

/** Line breaks stay; other signs that nobody sees go, those that turn the direction of a text included. */
const seen = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{C}\n\t]/gu, '')
    .trim()
/** By whole signs: a half one at the cut goes too. */
const upTo = (text: string, max: number) => text.slice(0, max).replace(/\p{Cs}$/u, '').trim() // prettier-ignore

/** `listed`: who is on the card's list already. Any other @name loses its @, or the draft would add an agent. */
const names = (text: string, listed: ReadonlySet<string>) =>
  // Behind a letter it is no name but an address.
  text.replace(
    /(?<![\p{L}\p{N}\p{M}_.+\-/])@+([a-z0-9][a-z0-9_-]*)/giu,
    (all: string, id: string) => (listed.has(id.toLowerCase()) ? `@${id}` : id),
  )

/** Null: it is no draft. */
export function readDraft(raw: string, listed: ReadonlySet<string>): Draft | null {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n\s*```\s*$/.exec(raw)
  let value: unknown
  try {
    value = JSON.parse(fenced?.[1] ?? raw)
  } catch {
    return null
  }
  const answer = AnswerSchema.safeParse(value)
  if (!answer.success) return null
  const text = upTo(names(seen(answer.data.goal), listed), GOAL_TEXT_MAX)
  if (!text) return null
  const lines = answer.data.doneWhen
    .map((line) => upTo(seen(line).replace(/\s+/g, ' '), GOAL_LINE_MAX))
    .filter(Boolean)
  return { text, lines: [...new Set(lines)].slice(0, GOAL_LINES_MAX) }
}

/** The card with the draft in it. Lines that the person wrote stay, and so does everything a draft has no say in. */
export function withDraft(orders: GoalOrders, draft: Draft, newId: () => string): GoalOrders {
  const kept = orders.doneWhen.filter(({ words }) => words.trim() !== '')
  const had = new Set(kept.map(({ words }) => words))
  const added = draft.lines
    .filter((words) => !had.has(words))
    .map((words) => ({ id: newId(), kind: 'see' as const, words }))
  return { ...orders, text: draft.text, doneWhen: [...kept, ...added].slice(0, GOAL_LINES_MAX) }
}
