import { compactSession } from './compact.ts'
import { coversTo, keptTokens, summaryEntry, WORTH_TOKENS } from './compaction-plan.ts'
import { entryBytes, estimateTokens, requestTokens } from './context.ts'
import { pairTools } from './tool-pairs.ts'
import {
  TurnError,
  type Clock,
  type Entry,
  type History,
  type ModelProvider,
  type ModelTarget,
  type ProviderFor,
  type TurnStore,
} from './types.ts'

/** The whole turns that an automatic summary leaves as they are. */
const KEPT_TURNS = 2

const tokensOf = (entries: readonly Entry[]) =>
  entries.reduce((sum, entry) => sum + estimateTokens(entryBytes(entry)), 0)
const sizeOf = (entries: readonly Entry[]) => {
  const messages = pairTools(entries)
  return { messages: messages.length, tokens: requestTokens('', messages) }
}

/**
 * Puts a summary in the place of a turn's older history. `failed`: calls may have been paid for, and the history is as it was.
 * It never makes the turn fail: only an error of the store gets out.
 */
export async function makeRoom(
  ask: {
    history: History
    target: ModelTarget
    /** The size of the request that the vendor found too long, by Score's estimate; null when none was sent. */
    refused: number | null
    signal: AbortSignal
  },
  { providerFor, store, clock }: { providerFor: ProviderFor; store: TurnStore; clock: Clock },
): Promise<'stored' | 'failed' | 'nothing'> {
  const { history, target, refused, signal } = ask
  // One that failed was paid for: not again with each message, but when there is more to say.
  const { failedAt } = history
  if (failedAt !== undefined) {
    const since = history.entries.filter((entry) => entry.seq >= failedAt)
    if (tokensOf(since) < WORTH_TOKENS) return 'nothing'
  }
  const entries = history.olderTurns > 0 ? await store.wholeHistory() : history.entries
  // A refused request was larger than the window, so the window is smaller than that, whatever is known of it.
  const window =
    refused === null ? target.windowTokens : Math.min(refused, target.windowTokens ?? refused)
  const point = coversTo(
    { entries, tokensOf: (entry) => tokensOf([entry]) },
    { turns: KEPT_TURNS, tokens: keptTokens(window) },
  )
  if (point === null) return 'nothing'

  let provider: ModelProvider
  try {
    provider = providerFor(target.providerId)
  } catch (error) {
    // The turn's own call will say it.
    if (error instanceof TurnError) return 'nothing'
    throw error
  }
  const windowTokens = refused === null || window === null ? window : Math.floor(window / 2)
  const made = await compactSession(
    { entries, coversTo: point, target: { ...target, windowTokens }, signal },
    { provider, store, clock },
  )
  if (!made.ok || signal.aborted) return 'failed'

  const kept = entries.filter((entry) => entry.standsFor === undefined && entry.seq > point)
  const covered = entries.filter((entry) => entry.standsFor === undefined && entry.seq <= point)
  const earlier = entries.find((entry) => entry.standsFor !== undefined)?.standsFor ?? 0
  const turns = earlier + new Set(covered.map((entry) => entry.turnId)).size
  const before = sizeOf(entries)
  const after = sizeOf([summaryEntry(0, made.text, turns), ...kept])
  // Longer than what it stands for: then the turns themselves are better.
  if (after.tokens >= before.tokens) return 'failed'
  const stored = await store.saveSummary({ text: made.text, coversTo: point, before, after })
  return stored ? 'stored' : 'failed'
}
