import type { ScoreEngine } from '../../src/engines/registry.ts'

type Request<K extends 'rewindSession' | 'compactSession'> = Parameters<
  NonNullable<ScoreEngine[K]>
>[0]
type SkipReason = Extract<
  Awaited<ReturnType<ScoreEngine['rewindSession']>>,
  { status: 'skipped' }
>['reason']
type FailReason = Extract<
  Awaited<ReturnType<NonNullable<ScoreEngine['compactSession']>>>,
  { status: 'failed' }
>['reason']

const PARTS = [
  { kind: 'system_prompt', label: 'System prompt', tokens: 3_000 },
  { kind: 'tool_definitions', label: 'Tool definitions', tokens: 9_000 },
  { kind: 'mcp', label: 'MCP tools', tokens: 4_000 },
  { kind: 'skills', label: 'Skills', tokens: 2_000 },
  { kind: 'memory', label: 'Memory', tokens: 1_000 },
  { kind: 'conversation', label: 'Messages', tokens: 35_000 },
] as const
const COMPACTED = [
  { kind: 'system_prompt', label: 'System prompt', tokens: 3_000 },
  { kind: 'tool_definitions', label: 'Tool definitions', tokens: 3_500 },
  { kind: 'conversation', label: 'Messages', tokens: 2_500 },
] as const

/**
 * Answers the engine's three calls about a session itself, and writes down what was asked: for tests of the routes, which
 * have no turns in it. What the engine does with a session is proven in `test/score`.
 */
export function madeUpSessions(engine: ScoreEngine) {
  const compacted = new Set<string>()
  const made = {
    rewinds: [] as Pick<Request<'rewindSession'>, 'agentId' | 'sessionId' | 'turns'>[],
    rewindSkips: new Map<string, SkipReason>(),
    compactions: [] as Pick<Request<'compactSession'>, 'agentId' | 'sessionId' | 'keepRecent'>[],
    compactFailures: new Map<string, FailReason>(),
    compactDelayMs: 0,
    /** The engine can't say what fills the session. */
    noBreakdown: false,
  }
  const calls: Pick<ScoreEngine, 'rewindSession' | 'compactSession' | 'sessionContext'> = {
    rewindSession({ agentId, sessionId, turns, dryRun }) {
      const reason = made.rewindSkips.get(agentId)
      if (reason) return Promise.resolve({ status: 'skipped', reason })
      if (dryRun) return Promise.resolve({ status: 'ready' })
      made.rewinds.push({ agentId, sessionId, turns })
      return Promise.resolve({ status: 'rewound', turnsUndone: turns, rewoundCount: turns * 2 })
    },
    async compactSession({ agentId, sessionId, keepRecent }) {
      if (made.compactDelayMs > 0) await new Promise((r) => setTimeout(r, made.compactDelayMs))
      const reason = made.compactFailures.get(agentId)
      if (reason) return { status: 'failed', reason }
      if (compacted.has(sessionId)) return { status: 'nothing' }
      made.compactions.push({
        ...{ agentId, sessionId },
        ...(keepRecent === undefined ? {} : { keepRecent }),
      })
      compacted.add(sessionId)
      return {
        status: 'compacted',
        before: { messages: 40, tokens: 54_000 },
        after: { messages: 8 + (keepRecent ?? 2) * 2, tokens: 9_000 },
        summary: '## Goal\nShip the launch checklist.\n\n## Open\n- Confirm the date.',
      }
    },
    sessionContext({ sessionId }) {
      if (made.noBreakdown) return Promise.resolve(null)
      const parts = compacted.has(sessionId) ? COMPACTED : PARTS
      return Promise.resolve({
        ...{ window: 128_000, model: 'example-model', source: 'provider_usage' },
        ...{ autoCompactAt: 64_000, parts: [...parts] },
        used: parts.reduce((sum, { tokens }) => sum + tokens, 0),
      })
    },
  }
  Object.assign(engine, calls)
  return made
}
export type MadeUpSessions = ReturnType<typeof madeUpSessions>
