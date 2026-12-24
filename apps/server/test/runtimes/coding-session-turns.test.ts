import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { attachRunMessage } from '../../src/domain/message-runs-turns.ts'
import type { Observation } from '../../src/hub/ingest.ts'
import { createAntigravityParser } from '../../src/runtimes/coding/antigravity.ts'
import { createClaudeParser } from '../../src/runtimes/coding/claude-parser.ts'
import { createCodexParser } from '../../src/runtimes/coding/codex-parser.ts'
import { eventObservation } from '../../src/runtimes/coding/translate-events.ts'
import { terminalObservation } from '../../src/runtimes/coding/translate-terminal.ts'
import type { RunTranslation } from '../../src/runtimes/coding/translate-types.ts'
import { NOW, storeRun } from '../engines/engines-helpers.ts'
import { copyOf, engineSuite, rows, turnFor } from '../score/engine-helpers.ts'

// RT.U1-36: turns of one session as the real programs said them, from their lines to what limits, speeds and Reports read.

engineSuite()

const parsers = {
  'claude-code': createClaudeParser,
  codex: createCodexParser,
  antigravity: createAntigravityParser,
}
const END = new Date(Date.parse(NOW) + 10_000).toISOString()

/** One turn in a chat. `resumes`: the session it goes on with. */
function turn(
  db: ScoreDb,
  id: string,
  runtime: keyof typeof parsers,
  lines: object[],
  { resumes = null, failed = false }: { resumes?: string | null; failed?: boolean } = {},
) {
  const { turnId } = turnFor(db)
  storeRun(db, id, 'builder', runtime)
  db.sqlite.prepare('UPDATE runs SET session_id = ? WHERE id = ?').run(resumes, id)
  db.tx((sqlite) => attachRunMessage(sqlite, turnId, id, NOW))
  const translation: RunTranslation = {
    ...{ runId: id, agentId: 'builder', jobId: null, subagentJobId: null, owned: false },
    ...{ seq: 0, calls: new Map(), usage: null },
  }
  const apply = (observation: Observation) =>
    db.tx((sqlite) =>
      observation.apply({ sqlite, now: END } as Parameters<Observation['apply']>[0]),
    )
  const parser = parsers[runtime]('/work')
  lines
    .flatMap((line) => parser.parse(JSON.stringify(line)))
    .forEach((event, at) => apply(eventObservation(translation, event, at)))
  const status = failed ? 'failed' : 'completed'
  apply(terminalObservation(translation, { status, output: 'Done.', costKind: 'estimated' }))
  const [run] = rows(
    db,
    `SELECT input_tokens, output_tokens, cost_usd FROM runs WHERE id = '${id}'`,
  )
  const [said] = rows(
    db,
    `SELECT speed FROM messages WHERE id = (SELECT message_id FROM message_runs WHERE run_id = '${id}')`,
  )
  const tokens = rows(
    db,
    `SELECT input_tokens AS input, cached_tokens AS cached, cache_write_tokens AS written, output_tokens AS output
     FROM coding_tokens WHERE run_id = '${id}'`,
  )
  return { run, tokens, speed: said?.['speed'] ? JSON.parse(String(said['speed'])) : null }
}
const spentNanos = (db: ScoreDb) =>
  Number(
    rows(db, "SELECT spent_nanos FROM jobs WHERE room_id = 'direct-builder'")[0]!['spent_nanos'],
  )

const claude = (cost: number, output: number, read: number, written: number) => [
  { type: 'system', subtype: 'init', session_id: 's-claude', model: 'haiku', cwd: '/work' },
  {
    ...{ type: 'result', subtype: 'success', is_error: false, result: 'Done.', ttft_ms: 2000 },
    ...{ session_id: 's-claude', total_cost_usd: cost },
    usage: {
      ...{ input_tokens: 10, output_tokens: 3 },
      ...{ cache_read_input_tokens: 500, cache_creation_input_tokens: 38 },
    },
    modelUsage: {
      haiku: {
        ...{ inputTokens: 0, outputTokens: output, costUSD: cost },
        ...{ cacheReadInputTokens: read, cacheCreationInputTokens: written },
      },
    },
  },
]

test('Claude Code says the cost and tokens of its session: a limit counts each turn once, by the numbers of real turns', () => {
  const { db } = copyOf()
  const resumes = 's-claude'
  const each = [
    turn(db, 'r1', 'claude-code', claude(0.00299611, 3, 11901, 14377)),
    turn(db, 'r2', 'claude-code', claude(0.00326818, 6, 38178, 14415), { resumes }),
    turn(db, 'r3', 'claude-code', claude(0.00354062, 9, 64492, 14453), { resumes }),
  ]
  expect(each.map(({ run }) => run!['cost_usd'])).toEqual([0.00299611, 0.00027207, 0.00027244])
  // The chat's spending, which every limit reads, is what Claude Code said last.
  expect(spentNanos(db)).toBe(3_540_620)
  expect(each.map(({ tokens }) => tokens)).toEqual([
    [{ input: 26278, cached: 11901, written: 14377, output: 3 }],
    [{ input: 26315, cached: 26277, written: 38, output: 3 }],
    [{ input: 26352, cached: 26314, written: 38, output: 3 }],
  ])
  // `usage` is of the turn already: 3 tokens in the 8 seconds after the first one.
  expect(each.map(({ run }) => run!['output_tokens'])).toEqual([3, 3, 3])
  expect(each.map(({ speed }) => speed.tokensPerSecond)).toEqual([3 / 8, 3 / 8, 3 / 8])
})

test('Codex and Antigravity say the tokens of their session: a run and its speed have those of the turn, a failed turn too', () => {
  const { db } = copyOf()
  const codex = (input: number, cached: number, output: number) => [
    { type: 'thread.started', thread_id: 's-codex' },
    {
      type: 'turn.completed',
      usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output },
    },
  ]
  const resumes = 's-codex'
  const said = [
    turn(db, 'c1', 'codex', codex(53133, 40000, 900)),
    turn(db, 'c2', 'codex', codex(252316, 200000, 2100), { resumes }),
    turn(db, 'c3', 'codex', codex(359340, 300000, 2500), { resumes }),
  ]
  expect(said.map(({ run }) => [run!['input_tokens'], run!['output_tokens']])).toEqual([
    [53133, 900],
    [199183, 1200],
    [107024, 400],
  ])
  expect(said.map(({ speed }) => speed.outputTokens)).toEqual([900, 1200, 400])

  const agy = (input: number, output: number) => [
    { event: 'init', conversation_id: 's-agy', init: { cwd: '/work', tools: [] } },
    {
      event: 'result',
      result: {
        ...{ conversation_id: 's-agy', status: 'SUCCESS', response: 'Done.' },
        usage: { input_tokens: input, output_tokens: output, total_tokens: input + output },
      },
    },
  ]
  const on = { resumes: 's-agy' }
  const real = [
    turn(db, 'a1', 'antigravity', agy(44620, 21309), { failed: true }),
    turn(db, 'a2', 'antigravity', agy(65425, 29905), on),
    turn(db, 'a3', 'antigravity', agy(81233, 37296), on),
    turn(db, 'a4', 'antigravity', agy(97765, 39071), on),
  ]
  expect(real.map(({ run }) => [run!['input_tokens'], run!['output_tokens']])).toEqual([
    [44620, 21309],
    [20805, 8596],
    [15808, 7391],
    [16532, 1775],
  ])
})

test('a run that resumed nothing began its session, whatever is known under that id', () => {
  const { db } = copyOf()
  const first = turn(db, 'r1', 'claude-code', claude(0.5, 3, 100, 10))
  const again = turn(db, 'r2', 'claude-code', claude(0.6, 4, 200, 10))
  expect([first, again].map(({ run }) => run!['cost_usd'])).toEqual([0.5, 0.6])
})
