import type { AgentDetail, Engine } from '@score/contract'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ScoreDb } from '../../src/db/index.ts'
import { defaultAgentStyle, reconcileAgents } from '../../src/domain/agents.ts'
import { runDraft } from '../../src/domain/engine/run-records.ts'
import { changeEngine, folderAfter } from '../../src/domain/engine-change/apply.ts'
import type { ChangeableEngine } from '../../src/domain/engine-change/preview.ts'
import {
  attachRunMessage,
  completeRunMessage,
  reserveMessageRun,
} from '../../src/domain/message-runs.ts'
import { insertRoom, storeMessage } from '../../src/domain/rooms.ts'
import { RoutingDispatcher } from '../../src/domain/routing-dispatch.ts'
import { enginePort, type EnginePort } from '../../src/engines/registry.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import type { CodingRuntime } from '../../src/runtimes/coding/service.ts'
import { cliSessionFor, rememberCliSession } from '../../src/runtimes/coding/store.ts'
import { upsertSession } from '../../src/runtimes/score/transcript.ts'
import { openMigrated } from '../orchestration/harness-db.ts'
import { recordingPort, recordingScore, storeAgent, storeProfile } from './engines-helpers.ts'

// Two engines that only write down what they were asked, behind the real registry, dispatcher and database.

export const MODEL = { providerId: 'example', model: 'example-large' }
export interface Started {
  engine: Engine
  agentId: string
  turnId: string
  runId: string
  roomId: string
  input: string
  model: string | undefined
  /** The program's own session that the turn went on with. */
  resumed: string | null
}

export interface ChangeWorld {
  db: ScoreDb
  ingest: Ingest
  port: EnginePort
  dispatcher: RoutingDispatcher
  started: Started[]
  /** Every Stop, by the engine that got it. */
  stopped: { engine: Engine; runId: string }[]
  errors: unknown[]
  /** What a Hermes of `team.hermes` was asked beyond its list and its turns. Each such call throws. */
  asked: string[]
  room(id: string, members: string[], kind?: 'room' | 'direct', lead?: string | null): void
  /** The person writes in the chat; the agent's turn is queued. Gives the message's id. */
  ask(roomId: string, agentId: string, text?: string): Promise<string>
  finish(runId: string, output?: string | null): Promise<void>
  change(agentId: string, to: ChangeableEngine): ReturnType<typeof changeEngine>['changed']
}

/** `coders` start on Codex, `writers` on Score, `hermes` (RT.R7-4) on Hermes, whose port has nothing else but their turns. */
export async function withChangeWorld(
  team: { coders: string[]; writers: string[]; hermes?: string[] },
  work: (world: ChangeWorld) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'score-change-'))
  const db = openMigrated(dir)
  const ingest = createIngest(db)
  for (const id of team.coders) storeAgent(db, id, 'codex')
  for (const id of team.writers) storeProfile(db, id, 'score')
  // Also the provider, when nobody is on Score yet.
  storeProfile(db, 'provider-only', 'score', true)

  const started: Started[] = []
  const stopped: ChangeWorld['stopped'] = []
  const errors: unknown[] = []
  const asked: string[] = []
  const startOn =
    (engine: Engine) =>
    async (req: {
      agentId: string
      input: string
      turnId?: string
      sessionId?: string
      model?: string
    }) => {
      const runId = `${engine}-run-${started.length + 1}`
      const turnId = req.turnId!
      const { room_id: roomId, job_id: jobId } = db.sqlite
        .prepare('SELECT room_id, job_id FROM message_runs WHERE turn_id = ?')
        .get(turnId) as { room_id: string; job_id: string }
      const resumed = engine === 'codex' ? cliSessionFor(db.sqlite, jobId, req.agentId) : null
      const { agentId, input, model } = req
      started.push({ engine, agentId, turnId, runId, roomId, input, model, resumed })
      await ingest.submit({
        source: 'test',
        identity: `start:${runId}`,
        apply: ({ sqlite, now }) => {
          sqlite
            .prepare(
              `INSERT INTO runs (id, profile, origin, score_turn_id, session_id, status, started_at, updated_at, runtime)
               VALUES (?, ?, 'score', ?, ?, 'running', ?, ?, ?)`,
            )
            .run(runId, agentId, turnId, req.sessionId ?? null, now, now, engine)
          if (engine === 'codex') rememberCliSession(sqlite, jobId, agentId, `cli-${runId}`, now)
          else if (engine === 'score')
            upsertSession(sqlite, { agentId, sessionId: req.sessionId!, roomId, jobId }, now)
          return [runDraft(sqlite, runId), ...attachRunMessage(sqlite, turnId, runId, now)]
        },
      })
      return { runId }
    }
  const stopOn = (engine: Engine) => (req: { runId: string }) => {
    stopped.push({ engine, runId: req.runId })
    return Promise.resolve('stopped')
  }
  const coding = {
    turnedOffReason: () => null,
    details: () => Promise.resolve([]),
    startRun: startOn('codex'),
    stopRun: stopOn('codex'),
  } as unknown as CodingRuntime
  const { score } = recordingScore([], {
    startRun: startOn('score'),
    stopRun: stopOn('score') as never,
    hasPlace: () => true,
  })
  // A Hermes that still has every profile, whatever Score did with the agent meanwhile.
  const profiles = (team.hermes ?? []).map((id, at) => hermesDetail(id, at))
  const theirs: Record<string, unknown> = {
    executionHold: () => null,
    ...(team.hermes && {
      ...{ startRun: startOn('hermes'), stopRun: stopOn('hermes') },
      ...{ listAgents: async () => profiles, listAgentDetails: async () => profiles },
    }),
  }
  const hermes = new Proxy(recordingPort().port, {
    get: (target, name) => {
      if (Object.hasOwn(theirs, name)) return theirs[name as string]
      if (team.hermes)
        return () => {
          asked.push(String(name))
          throw new Error(`Hermes was asked for ${String(name)}`)
        }
      return Reflect.get(target, name) as unknown
    },
  })
  const port = enginePort({ port: hermes, db, coding, score })
  const dispatcher = new RoutingDispatcher(db, ingest, port, (error) => errors.push(error))
  let seq = 0
  if (profiles.length > 0) await reconcileAgents(ingest, await port.engines.listAgentDetails())
  try {
    await work({
      ...{ db, ingest, port, dispatcher, started, stopped, errors, asked },
      room(id, members, kind = 'room', lead = null) {
        const now = new Date().toISOString()
        db.tx((sqlite) =>
          insertRoom(
            sqlite,
            { id, name: id, kind, leadAgentId: kind === 'direct' ? members[0]! : lead, members },
            now,
          ),
        )
      },
      async ask(roomId, agentId, text = `Question ${seq + 1}`) {
        const id = `m${++seq}`
        await ingest.submit({
          source: 'test',
          identity: id,
          apply: ({ sqlite, now }) => {
            const drafts = storeMessage(
              sqlite,
              {
                ...{ id, roomId, author: { kind: 'you' }, to: [], refs: [] },
                parts: [{ kind: 'text', text }],
                createdAt: now,
                streaming: false,
              },
              now,
            )
            reserveMessageRun(
              sqlite,
              {
                ...{ parentMessageId: id, roomId, agentId, chainId: id },
                ...{ hop: 0, input: text, agents: [] },
              },
              now,
            )
            return drafts
          },
        })
        return id
      },
      async finish(runId, output = 'Done.') {
        await ingest.submit({
          source: 'test',
          identity: `end:${runId}`,
          apply: ({ sqlite, now }) => {
            sqlite
              .prepare(
                "UPDATE runs SET status = 'completed', ended_at = ?, output = ? WHERE id = ?",
              )
              .run(now, output, runId)
            return [
              runDraft(sqlite, runId),
              ...completeRunMessage(sqlite, runId, now, {
                ...{ output, status: 'completed' },
                ...(output === null ? {} : { reply: output }),
              }),
            ]
          },
        })
      },
      change: (agentId, to) => changeNow(db, agentId, to),
    })
  } finally {
    await dispatcher.close()
    await ingest.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

export const hermesDetail = (id: string, at = 0): AgentDetail => ({
  ...{ id, name: id, role: 'Helps', style: defaultAgentStyle(at), status: 'idle', activity: null },
  ...{ model: null, served: true, tagline: '', personality: { excerpt: '', source: 'SOUL.md' } },
  ...{ reportsTo: null, worksIn: null, rulesFile: null, skills: [], memory: [], tools: [] },
  ...{ helpersMax: null, routines: [], channels: [], permissions: [] },
})

/** The change as the route makes it, with a made-up folder instead of the disk's. */
export function changeNow(db: ScoreDb, agentId: string, to: ChangeableEngine) {
  return db.tx((sqlite) => {
    const stored = folderAfter(sqlite, agentId, to)
    const real = stored ?? (to === ('codex' satisfies Engine) ? `/made/${agentId}` : null)
    return changeEngine(
      sqlite,
      { agentId, to, model: MODEL, folder: { stored, real } },
      new Date().toISOString(),
    ).changed
  })
}
