import { compactByHand, type CompactDeps } from '../../src/runtimes/score/compact-run.ts'
import { FakeProvider, type FakeScripts } from '../../src/runtimes/score/fake-provider.ts'
import { Places } from '../../src/runtimes/score/places.ts'
import { answers, longChat, summaryOf } from './compaction-helpers.ts'
import { realClock, rows, runRow } from './engine-helpers.ts'

/** A chat of the real engine, and the summary that a person asks for beside it. Only the model is made up. */
export function handChat(
  options: Parameters<typeof longChat>[0] & { byHand?: FakeScripts; places?: number } = {},
) {
  const made = longChat({ window: null, ...options })
  const { db, chat } = made
  const provider = new FakeProvider(options.byHand ?? ((request) => answers(summaryOf(request))))
  const places = new Places(options.places ?? 8)
  const errors: unknown[] = []
  const deps: CompactDeps = {
    ...{ db, ingest: chat.ingest, places, clock: realClock },
    provider: () => provider,
    priceCall: ({ usage }) =>
      usage ? { kind: 'reported', usd: 0.25, priceVersion: null } : { kind: 'unknown' },
    windowOf: () => options.window ?? null,
    frozen: () => null,
    onError: (error) => errors.push(error),
  }
  const { agentId, sessionId } = chat
  return {
    ...made,
    ...{ deps, places, handErrors: errors, handRequests: provider.requests },
    compact: (
      keepRecent = 2,
      own: Partial<CompactDeps> = {},
      signal = new AbortController().signal,
    ) => compactByHand({ ...deps, ...own }, { agentId, sessionId, keepRecent }, signal),
    /** The runs of the summaries that were asked for, oldest first. */
    handRuns: () =>
      rows(
        db,
        "SELECT id FROM runs WHERE runtime = 'score' AND score_turn_id IS NULL ORDER BY rowid",
      ).map(({ id }) => runRow(db, String(id))),
    /** Turns of about 1,000 tokens each. */
    async talk(turns: number, from = 0) {
      for (let i = from; i < from + turns; i += 1)
        await chat.turn(`m${i}`, {
          ...{ end: 'completed' as const, tools: [], cut: false },
          text: 'word '.repeat(600),
        })
    },
  }
}
