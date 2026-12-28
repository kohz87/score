import { randomUUID } from 'node:crypto'
import type { LongWork } from '@score/contract'
import type { ScoreDb } from '../../../db/index.ts'
import type { DomainEventDraft, Ingest } from '../../../hub/ingest.ts'
import { endPart, noteOwnPart } from '../door.ts'
import { goalRow, isOpenPart, partsOfRound } from '../store.ts'

// The sub-agents that a program starts by itself, in the goal's tree (decision 241). Told by the engine; they work in the name of
// their agent, and end with its turn at the latest.

export function ownParts(deps: {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  workOf(this: void, runId: string): LongWork | null
  onError(this: void, error: unknown): void
}): (runId: string) => void {
  const { db, ingest, workOf, onError } = deps
  return (runId) => {
    const step = db.read((sqlite) =>
      sqlite
        .prepare(
          `SELECT s.goal_id, s.part_id FROM goal_steps s JOIN message_runs m ON m.turn_id = s.turn_id
           WHERE m.run_id = ? AND s.state = 'going' AND s.part_id IS NOT NULL`,
        )
        .get(runId),
    )
    if (!step) return
    const agents = workOf(runId)?.agents
    if (!agents?.length) return
    const goalId = String(step['goal_id'])
    const of = String(step['part_id'])
    ingest
      .submit({
        source: 'goals',
        identity: randomUUID(),
        apply({ sqlite, now }) {
          const goal = goalRow(sqlite, goalId)
          const parts = partsOfRound(sqlite, goalId, goal.round)
          const parent = parts.find(({ id }) => id === of)
          if (goal.state !== 'running' || !parent || !isOpenPart(parent)) return []
          const events: DomainEventDraft[] = []
          for (const agent of agents) {
            const id = `${of}:${agent.id}`
            const known = parts.find((part) => part.id === id)
            const over = agent.state !== 'running'
            if (!known && !over) events.push(...noteOwnPart(sqlite, goalId, { of, id, words: agent.name }, now)) // prettier-ignore
            const state =
              agent.state === 'failed' || agent.state === 'stopped' ? agent.state : 'done'
            if (known && over && isOpenPart(known))
              events.push(...endPart(sqlite, goalId, id, { state, result: null, commit: null, found: false }, now)) // prettier-ignore
          }
          // All of them say the same: read it again.
          return events.slice(0, 1)
        },
      })
      .catch(onError)
  }
}
