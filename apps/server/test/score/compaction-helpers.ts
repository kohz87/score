import type { Ingest } from '../../src/hub/ingest.ts'
import { MISSING } from '../../src/runtimes/score/compact.ts'
import { SUMMARY_START } from '../../src/runtimes/score/compaction-plan.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import type { ScoreEngineDeps } from '../../src/runtimes/score/engine.ts'
import type { Clock, Entry, ModelRequest } from '../../src/runtimes/score/types.ts'
import { copyOf, engineOn, ended, realClock, rows, USAGE } from './engine-helpers.ts'
import { chatOn, PLAIN, type Chat } from './rewind-helpers.ts'

// Chats that are too long for their model: turns written straight into the database, and turns that the real engine and loop
// play. Only the model is made up.

export const isSummary = ({ system }: ModelRequest) =>
  system.startsWith('The earlier part of a conversation of yours')
export const textOf = ({ messages }: ModelRequest) =>
  messages.flatMap(({ parts }) => parts.map((p) => ('text' in p ? p.text : ''))).join('\n\n')
/** Whether the model got a summary in the place of old turns. */
export const hasSummary = (request: ModelRequest) => textOf(request).startsWith(SUMMARY_START)

export const answers = (text: string): FakeStep[] => [
  { event: { kind: 'text', text } },
  { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } },
]
/** Another text gives another summary. */
export function summaryOf(request: ModelRequest): string {
  let hash = 7
  for (const char of textOf(request)) hash = (hash * 31 + char.charCodeAt(0)) % 1_000_003
  return `Goal and decisions, number ${hash}.`
}

/** Turns of this many bytes, a question and an answer each. */
export const past = (turns: number, bytes: number): Entry[] =>
  Array.from({ length: turns }, (_, i) => [
    { seq: 2 * i + 1, turnId: `t${i}`, role: 'user' as const, text: `q${i}` },
    {
      ...{ seq: 2 * i + 2, turnId: `t${i}`, role: 'assistant' as const },
      text: `a${i} `.padEnd(bytes, 'x'),
    },
  ]).flat()

/** The short waits of a retry take no time; the long ones are real, and never end in a test. */
const quickClock: Clock = {
  now: Date.now,
  sleep: (ms, signal) => realClock.sleep(ms <= 4000 ? 0 : ms, signal),
}

export function longChat(
  options: {
    window?: number | null
    /** What the model does with a request for a summary; the n-th of this chat, from 1. */
    summary?: (request: ModelRequest, n: number) => readonly FakeStep[]
    reply?: (request: ModelRequest) => readonly FakeStep[]
    made?: ReturnType<typeof copyOf>
    engine?: Partial<ScoreEngineDeps>
  } = {},
) {
  const { window = 8000, made = copyOf() } = options
  // Everything happens in the time of the chat, so that a rewind finds what came after a message.
  const ingest: Ingest = {
    ...made.ingest,
    submit: (observation) =>
      made.ingest.submit({
        ...observation,
        apply: (context) => observation.apply({ ...context, now: chat.tick() }),
      }),
  }
  const chat: Chat = chatOn({ db: made.db, ingest })
  let summaries = 0
  const { engine, provider, errors } = engineOn(
    { db: made.db, ingest },
    {
      ...{ runTurn, clock: quickClock, windowOf: () => window },
      scripts: (request) => {
        if (!isSummary(request)) return options.reply?.(request) ?? answers('Fine.')
        summaries += 1
        return options.summary?.(request, summaries) ?? answers(summaryOf(request))
      },
      ...options.engine,
    },
  )
  const start = async (id: string, input = `asked ${id}`): Promise<string> => {
    chat.say(id)
    const [turn] = rows(chat.db, 'SELECT turn_id FROM message_runs WHERE parent_message_id = ?', id)
    const turnId = String(turn!['turn_id'])
    chat.events.push({
      ...{ id, shape: PLAIN, covers: null, at: chat.tick(), undone: false, forgotten: false },
    })
    return (await engine.startRun({ agentId: 'builder', input, turnId })).runId
  }
  return {
    ...{ chat, engine, provider, errors, start, db: made.db },
    /** A whole turn through the engine. */
    async play(id: string, input?: string) {
      const from = provider.requests.length
      const run = await ended(made.db, await start(id, input))
      return { run, runId: String(run['id']), requests: provider.requests.slice(from) }
    },
    summaries: () =>
      rows(made.db, "SELECT * FROM score_entries WHERE role = 'summary' ORDER BY seq"),
    calls: (runId: string) =>
      rows(made.db, 'SELECT * FROM model_calls WHERE run_id = ? ORDER BY n', runId),
    events: () =>
      rows(made.db, "SELECT data FROM events WHERE type = 'session.compacted' ORDER BY rowid").map(
        (row) => JSON.parse(String(row['data'])) as Record<string, unknown>,
      ),
  }
}
export { MISSING }
