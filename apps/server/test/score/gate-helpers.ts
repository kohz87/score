import type { ApprovalChoice, ListAnswer } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../src/db/index.ts'
import { ApprovalOutbox } from '../../src/domain/approval-outbox.ts'
import { pressList } from '../../src/domain/approval-lists.ts'
import {
  actionable,
  approvalDraft,
  approvalView,
  readApprovalRow,
} from '../../src/domain/approval-store.ts'
import { writeBaseline } from '../../src/domain/team-rules.ts'
import { getScoreAgent } from '../../src/domain/score-agents/store.ts'
import { enginePort, type ScoreEngine } from '../../src/engines/registry.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { createGate, type GateDeps, type GateRun } from '../../src/runtimes/score/gate.ts'
import { take } from '../../src/runtimes/score/tools/allowed.ts'
import { nameTable } from '../../src/runtimes/score/tools/names.ts'
import type { AskedCall, Place } from '../../src/runtimes/score/tools/types.ts'
import { upsertSession } from '../../src/runtimes/score/transcript.ts'
import { recordingPort, recordingScore } from '../engines/engines-helpers.ts'
import { AT, copyOf, rows } from './engine-helpers.ts'
import { FakeClock } from './loop-helpers.ts'

// One gate on one database, with the real outbox and a tool that only writes down that it was started.

export const FOLDER = '/work/example'
export const DOCKER: Place = { sandbox: 'docker', network: false, folder: FOLDER }
export const DANGEROUS = 'rm -rf build'
export const MCP = {
  serverId: 'files',
  address: 'https://tools.example/mcp',
  name: 'list',
  toolDigest: 'c'.repeat(64),
}
export const TABLE = nameTable(['shell', 'read_file', 'web_fetch', 'orch.start', MCP])

export const tick = async (times = 12) => {
  for (let i = 0; i < times; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

const placeOf = (sqlite: DatabaseSync, agentId: string): Place | null => {
  const agent = getScoreAgent(sqlite, agentId)
  return (
    agent && {
      sandbox: agent.sandbox,
      network: agent.network,
      folder: agent.workspace ?? FOLDER,
    }
  )
}

/** An open run of the agent in its Direct chat; the session is made when it isn't there. */
export function openRun(db: ScoreDb, runId: string, agentId = 'builder', sessionId = 's-1') {
  const roomId = `direct-${agentId}`
  const jobId = String(rows(db, 'SELECT id FROM jobs WHERE room_id = ?', roomId)[0]!['id'])
  db.tx((sqlite) => {
    sqlite
      .prepare(
        `INSERT INTO runs (id, profile, origin, score_turn_id, session_id, status, started_at, updated_at, runtime)
         VALUES (?, ?, 'score', ?, ?, 'running', ?, ?, 'score')`,
      )
      .run(runId, agentId, `turn-${runId}`, sessionId, AT, AT)
    upsertSession(sqlite, { agentId, sessionId, roomId, jobId }, AT)
  })
  return { runId, agentId, sessionId, jobId }
}
export type OpenRun = ReturnType<typeof openRun>

export function gateOn(
  made: { db: ScoreDb; ingest: Ingest } = copyOf(),
  own: Partial<GateDeps> & { clock?: FakeClock } = {},
) {
  const { db, ingest } = made
  const clock = own.clock ?? new FakeClock()
  if (!own.clock) clock.time = Date.parse(AT)
  const errors: unknown[] = []
  const log: string[] = []
  const gate = createGate({
    db,
    ingest,
    placeOf,
    ownRight: () => null,
    paused: (runId) => log.push(`paused ${runId}`),
    resume: (runId) => {
      log.push(`resumed ${runId}`)
      return Promise.resolve()
    },
    onError: (error) => errors.push(error),
    ...own,
    clock,
  })
  /** The engine's `deliverDecision`; a test may put something before it. */
  const engine: { deliver: ScoreEngine['deliverDecision'] } = {
    deliver: (req) => Promise.resolve(gate.answered(req)),
  }
  const { score } = recordingScore([], {
    deliverDecision: (req: Parameters<ScoreEngine['deliverDecision']>[0]) => engine.deliver(req),
  })
  // A Hermes that can do nothing: whatever is asked of it fails the test.
  const { port, calls: hermesCalls } = recordingPort({ status: null })
  const outbox = new ApprovalOutbox({
    db,
    ingest,
    port: enginePort({ port, db, score }),
    clock: clock.now,
    getDisabled: () => ['score-runs', 'gateway-approvals'],
  })
  /** Request ids of the tools that were started, in order. */
  const started: string[] = []

  const ask = async (
    run: OpenRun,
    name: string,
    args: unknown,
    options: { step?: number; place?: Place; signal?: AbortSignal; over?: Partial<AskedCall> } = {},
  ) => {
    const { step = 1, place = DOCKER, signal = new AbortController().signal } = options
    const requestId = `${run.runId}:${step}:1`
    const asked = { requestId, runId: run.runId, step, call: 1, name, args, ...options.over }
    const answer = await gate.ask(asked, { ...run, place, table: TABLE } satisfies GateRun, signal)
    if (answer.do === 'run') {
      take(answer.allowed)
      started.push(answer.allowed.requestId)
    }
    return answer
  }
  const shell = (run: OpenRun, command: string, step = 1, signal?: AbortSignal) =>
    ask(run, 'shell', { command }, { step, ...(signal ? { signal } : {}) })

  /** The person answers, as the route does it; false when the card takes no answer. */
  const decide = async (
    approvalId: string,
    choice: ApprovalChoice,
    list: ListAnswer = {},
  ): Promise<boolean> => {
    let taken = false
    await ingest.submit({
      source: 'test',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        const row = readApprovalRow(sqlite, approvalId)!
        if (!actionable(sqlite, row, { now: clock.now() })) return []
        pressList(sqlite, approvalView(sqlite, row, { now: clock.now() }), choice, list)
        taken = true
        sqlite
          .prepare(
            `INSERT INTO approval_deliveries (id, approval_id, choice, route, state, created_at, updated_at)
             VALUES (?, ?, ?, 'port', 'intent', ?, ?)`,
          )
          .run(randomUUID(), approvalId, choice, now, now)
        return approvalDraft(sqlite, approvalId, { now: clock.now() })
      },
    })
    return taken
  }
  const cards = () =>
    rows(db, "SELECT * FROM approvals WHERE origin = 'score-agent' ORDER BY rowid")
  /** The person answers the newest card, and the answer is delivered. */
  const answer = async (choice: ApprovalChoice, list: ListAnswer = {}) => {
    await tick()
    const card = cards().at(-1)
    const taken = card !== undefined && (await decide(String(card['id']), choice, list))
    await outbox.runOnce()
    await tick()
    return taken
  }
  /** Something says the row changed, though nothing did. */
  const falseWake = async (approvalId: string) => {
    await ingest.submit({
      source: 'test',
      identity: randomUUID(),
      apply: ({ sqlite }) => approvalDraft(sqlite, approvalId, { now: clock.now() }),
    })
    await tick()
  }
  const toolRows = () => rows(db, 'SELECT * FROM score_tool_runs ORDER BY rowid')
  const setMode = (
    mode: 'manual' | 'smart' | 'off',
    never: string[] = [],
    goAhead: string[] = [],
  ) => db.tx((sqlite) => writeBaseline(sqlite, { mode, never, goAhead }, AT))
  return {
    ...{ db, ingest, clock, gate, outbox, engine, errors, log, started, hermesCalls },
    ...{ ask, shell, decide, cards, answer, falseWake, toolRows, setMode },
  }
}
export type GateWorld = ReturnType<typeof gateOn>
