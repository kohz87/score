import type { Entry } from './types.ts'

// What a summary covers (RT-runtime.md 8.2). No side effects.

/** How the summary begins for the model. In the database it stands without this line. */
export const SUMMARY_START = 'Summary of the earlier part of this conversation, written by you:'

/** A line of the reply in whose turn a summary was stored. Not in sentences.ts: those are the ways a turn ends early. */
export const SUMMARISED = 'I summarised the earlier part of this chat.'

/** The stored summary as the model gets it. `standsFor`: how many turns it is there for. */
export const summaryEntry = (seq: number, text: string, standsFor: number): Entry => ({
  ...{ seq, turnId: `summary:${seq}`, role: 'user', standsFor },
  text: `${SUMMARY_START}\n\n${text}`,
})

export interface PlanFacts {
  entries: readonly Entry[]
  tokensOf(entry: Entry): number
}

const KEPT_TOKENS = 20_000
/** Less than this isn't worth a call, and after a failed one no other before as much was said again. */
export const WORTH_TOKENS = 2_000

/** How much stays word for word: 20,000 tokens, or a quarter of the window when that is less. */
export const keptTokens = (windowTokens: number | null): number =>
  windowTokens === null ? KEPT_TOKENS : Math.min(KEPT_TOKENS, Math.floor(windowTokens / 4))

/**
 * The last entry a summary would cover, or null when there is nothing worth covering. The cut lies between two turns, so a call
 * and its result stay together. An earlier summary is always covered, as only the newest one counts, but it is no reason for a
 * new one: a long one would be paid for again with every message.
 */
export function coversTo(
  { entries, tokensOf }: PlanFacts,
  keep: { turns: number; tokens: number },
): number | null {
  const turns: { turnId: string; last: number; tokens: number }[] = []
  for (const entry of entries) {
    if (entry.standsFor !== undefined) continue
    const tokens = tokensOf(entry)
    const turn = turns.at(-1)
    if (turn?.turnId === entry.turnId) {
      turn.last = entry.seq
      turn.tokens += tokens
    } else turns.push({ turnId: entry.turnId, last: entry.seq, tokens })
  }
  let cut = turns.length
  let kept = 0
  while (cut > 0 && (turns.length - cut < keep.turns || kept < keep.tokens)) {
    cut -= 1
    kept += turns[cut]!.tokens
  }
  const covered = turns.slice(0, cut).reduce((sum, turn) => sum + turn.tokens, 0)
  return cut === 0 || covered < WORTH_TOKENS ? null : turns[cut - 1]!.last
}
