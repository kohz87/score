import { randomUUID } from 'node:crypto'
import { providerRow } from '../../domain/model-providers.ts'
import { getScoreAgent } from '../../domain/score-agents/store.ts'
import type { ScoreEngine } from '../../engines/registry.ts'
import { agentTexts, type TurnSources } from './admission.ts'
import { compactByHand, type CompactDeps } from './compact-run.ts'
import { rewindScoreSession } from './rewind.ts'
import { hasOpenRun } from './run-row.ts'
import { sessionContextOf } from './session-context.ts'
import type { ToolSpec, TurnSpec } from './types.ts'

// What a person does with a whole session of a Score agent, beside its turns: take it back, sum it up, see how full it is.

/** The newest turns that a summary leaves word for word when the person names no number. */
const KEPT_TURNS = 2

/** What only a running turn finds out: the workspace, its rules and the tools. */
export type LastSent = Pick<TurnSpec, 'workspace' | 'rules'> & { tools: readonly ToolSpec[] }

export interface SessionCalls extends Required<
  Pick<ScoreEngine, 'rewindSession' | 'compactSession' | 'sessionContext'>
> {
  /** Told with every request of a turn. */
  sent(agentId: string, last: LastSent): void
  /** Ends the summaries that are being written, and waits for that. */
  close(): Promise<void>
}

export function createSessionCalls(
  deps: CompactDeps & Pick<TurnSources, 'memory' | 'takesPictures'>,
  /** What a turn that starts now would have, as far as that is known without one. */
  now: (agentId: string) => LastSent,
): SessionCalls {
  const { db, ingest, onError } = deps
  const closing = new AbortController()
  const writing = new Set<Promise<unknown>>()
  /** One for each agent. The size of a request is all it is for. */
  const last = new Map<string, LastSent>()

  return {
    async rewindSession(ask) {
      let answer: Awaited<ReturnType<ScoreEngine['rewindSession']>> = {
        status: 'skipped',
        reason: 'rewind_failed',
      }
      if (ask.dryRun)
        return db.read((sqlite) =>
          hasOpenRun(sqlite, ask) ? answer : rewindScoreSession(sqlite, ask, ''),
        )
      try {
        await ingest.submit({
          source: `score:${ask.agentId}`,
          identity: `score:rewind:${randomUUID()}`,
          apply({ sqlite, now: at }) {
            // Asked in the same write: a turn that begins after it reads the history without what was taken back.
            if (!hasOpenRun(sqlite, ask)) answer = rewindScoreSession(sqlite, ask, at)
            return []
          },
        })
        return answer
      } catch (error) {
        onError(error)
        return { status: 'skipped', reason: 'rewind_failed' }
      }
    },
    async compactSession({ agentId, sessionId, keepRecent = KEPT_TURNS }) {
      if (closing.signal.aborted) return { status: 'failed', reason: 'compact_failed' }
      const work = compactByHand(deps, { agentId, sessionId, keepRecent }, closing.signal)
      writing.add(work)
      try {
        return await work
      } finally {
        writing.delete(work)
      }
    },
    async sessionContext(key) {
      const { tools, ...workspace } = last.get(key.agentId) ?? now(key.agentId)
      return db.read((sqlite) => {
        const agent = getScoreAgent(sqlite, key.agentId)
        const job = sqlite
          .prepare('SELECT job_id AS id FROM score_sessions WHERE agent_id = ? AND session_id = ?')
          .get(key.agentId, key.sessionId) as { id: string } | undefined
        if (!agent || !job) return null
        const system = {
          ...agentTexts(sqlite, key.agentId, job.id, deps.memory, job.id),
          ...workspace,
        }
        return sessionContextOf(sqlite, {
          ...key,
          window: deps.windowOf(agent.model),
          system,
          tools,
          ...(deps.takesPictures?.(agent.model) ? { pictures: true } : {}),
          kind: providerRow(sqlite, agent.model.providerId)?.kind,
        })
      })
    },
    sent: (agentId, sent) => void last.set(agentId, sent),
    async close() {
      closing.abort()
      await Promise.allSettled(writing)
    },
  }
}
