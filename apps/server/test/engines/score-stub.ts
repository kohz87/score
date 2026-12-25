import type { AgentDetail } from '@score/contract'
import type { ScoreDb } from '../../src/db/index.ts'
import { runDraft } from '../../src/domain/engine/run-records.ts'
import { attachRunMessage, completeRunMessage } from '../../src/domain/message-runs.ts'
import type { ScoreEngine } from '../../src/engines/registry.ts'
import { HttpError } from '../../src/errors.ts'
import type { ServerPort } from '../../src/engines/port.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { recordingScore, storeProfile } from './engines-helpers.ts'

// Stands in for Score's own engine until RT.R2-5 builds it: it has places, refuses a turn outside the agent's Direct chat the
// way that engine will, and writes down every turn it started.

export const ONLY_DIRECT = 'Score agents work in their Direct chat only for now.'

type Start = Parameters<ScoreEngine['startRun']>[0]
export interface Started extends Start {
  runId: string
  roomId: string
}

export async function scoreStub(
  deps: { db: ScoreDb; ingest: Ingest; port: Pick<ServerPort, 'listAgentDetails'> },
  ids: readonly string[],
  places = 8,
): Promise<{
  score: ScoreEngine
  started: Started[]
  refused: Start[]
  finish(runId: string, output?: string): Promise<void>
}> {
  const { db, ingest } = deps
  const [template] = await deps.port.listAgentDetails()
  const agents = ids.map((id): AgentDetail => ({
    ...template!,
    id,
    name: id,
    engine: 'score',
    runtime: 'score',
  }))
  for (const id of ids) storeProfile(db, id, 'score')
  const started: Started[] = []
  const refused: Start[] = []
  const running = new Set<string>()
  const { score } = recordingScore(agents, {
    hasPlace: () => running.size < places,
    async startRun(req) {
      const room = db.sqlite
        .prepare(
          'SELECT r.id, r.kind, r.lead_agent_id AS owner FROM message_runs m JOIN rooms r ON r.id = m.room_id WHERE m.turn_id = ?',
        )
        .get(req.turnId!) as { id: string; kind: string; owner: string | null }
      if (room.kind !== 'direct' || room.owner !== req.agentId) {
        refused.push(req)
        throw new HttpError(422, 'unsupported_agent', ONLY_DIRECT, { notice: ONLY_DIRECT })
      }
      if (running.size >= places) throw new Error('Started without a place')
      const runId = `sr_${started.length + 1}`
      running.add(runId)
      started.push({ ...req, runId, roomId: room.id })
      await ingest.submit({
        source: 'test',
        identity: `start:${runId}`,
        apply: ({ sqlite, now }) => {
          sqlite
            .prepare(
              `INSERT INTO runs (id, profile, origin, score_turn_id, status, started_at, updated_at, runtime)
               VALUES (?, ?, 'score', ?, 'running', ?, ?, 'score')`,
            )
            .run(runId, req.agentId, req.turnId!, now, now)
          return [runDraft(sqlite, runId), ...attachRunMessage(sqlite, req.turnId!, runId, now)]
        },
      })
      return { runId }
    },
  })
  return {
    score,
    started,
    refused,
    async finish(runId, output = 'Done.') {
      running.delete(runId)
      await ingest.submit({
        source: 'test',
        identity: `end:${runId}`,
        apply: ({ sqlite, now }) => {
          sqlite
            .prepare("UPDATE runs SET status = 'completed', ended_at = ?, output = ? WHERE id = ?")
            .run(now, output, runId)
          return [
            runDraft(sqlite, runId),
            ...completeRunMessage(sqlite, runId, now, {
              output,
              reply: output,
              status: 'completed',
            }),
          ]
        },
      })
      await ingest.flushListeners()
    },
  }
}
