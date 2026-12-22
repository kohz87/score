import type { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { defaultJobId, sessionFor } from '../../src/domain/job-sessions.ts'
import {
  appendRunMessage,
  failMessageRun,
  reserveMessageRun,
} from '../../src/domain/message-runs.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import { getScoreAgent } from '../../src/domain/score-agents/store.ts'
import {
  createVersion,
  jobOfMessage,
  markRunsRewound,
  rewindableMessage,
  rewindScope,
} from '../../src/domain/versions.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { admitTurn } from '../../src/runtimes/score/admission.ts'
import { finishRun, type RunEnd } from '../../src/runtimes/score/finish.ts'
import { rewindScoreSession } from '../../src/runtimes/score/rewind.ts'
import { addEntry, addResult } from '../../src/runtimes/score/transcript.ts'
import { AT, rows, type Row } from './engine-helpers.ts'

// A chat with one Score agent, written turn by turn through the functions the engine uses, and gone back in as the route does
// it. It remembers by itself what was undone, so a test needn't believe the code.

export interface Shape {
  /** `never`: the turn never reached the engine. */
  end: RunEnd['status'] | 'never'
  /** Null: it said nothing. */
  text: string | null
  /** Steps with this many tools each. */
  tools: number[]
  /** The result of the last tool is missing, as after a crash. */
  cut: boolean
}
export const PLAIN: Shape = { end: 'completed', text: 'Fine.', tools: [], cut: false }

interface Event {
  id: string
  shape: Shape | null
  /** Of a summary: the turn it covers last. */
  covers: string | null
  at: string
  /** Gone from the transcript. */
  undone: boolean
  /** Gone from what the chat counts. */
  forgotten: boolean
}

export type Crash = 'no' | 'then again' | 'then on'

/** Everything of the transcript and the chat, without the marks. */
export const withoutMarks = (db: ScoreDb) => ({
  entries: rows(db, 'SELECT * FROM score_entries ORDER BY agent_id, session_id, seq').map(
    (row) => ({
      ...row,
      rewound_at: null,
    }),
  ),
  others: [
    ...['score_sessions', 'runs', 'message_runs', 'messages', 'score_tool_runs', 'approvals'],
    ...['model_calls', 'score_memory'],
  ].map((table) => rows(db, `SELECT * FROM ${table}`)),
})
export const marks = (db: ScoreDb, sessionId: string, agentId = 'builder') =>
  rows(
    db,
    'SELECT seq, turn_id, rewound_at FROM score_entries WHERE agent_id = ? AND session_id = ? ORDER BY seq',
    agentId,
    sessionId,
  )

export function chatOn(
  { db, ingest }: { db: ScoreDb; ingest: Ingest },
  where: { agentId?: string; roomId?: string; jobId?: string; seconds?: number } = {},
) {
  const { agentId = 'builder' } = where
  const { roomId = `direct-${agentId}` } = where
  const jobId = where.jobId ?? defaultJobId(db.sqlite, roomId)!
  const sessionId = sessionFor(db.sqlite, { roomId, jobId, agentId })
  const events: Event[] = []
  let seconds = where.seconds ?? 0
  const tick = () => new Date(Date.parse(AT) + (seconds += 1) * 1000).toISOString()
  const turnOf = (id: string) =>
    String(
      rows(db, 'SELECT turn_id FROM message_runs WHERE parent_message_id = ?', id)[0]!['turn_id'],
    )

  /** The person's message, and the turn that waits for it. */
  const say = (id: string): string => {
    const now = tick()
    db.tx((sqlite) => {
      storeMessage(
        sqlite,
        {
          ...{ id, roomId, jobId, to: [agentId], refs: [], streaming: false, createdAt: now },
          author: { kind: 'you' },
          parts: [{ kind: 'text', text: id }],
        },
        now,
      )
      const turn = { parentMessageId: id, chainId: id, roomId, agentId, hop: 0, input: id }
      reserveMessageRun(sqlite, { ...turn, agents: [agentId] }, now)
    })
    return id
  }

  /** The turn for that message, from its start to its end. */
  const answer = async (id: string, shape: Shape = PLAIN): Promise<string> => {
    const turnId = turnOf(id)
    const at = tick()
    if (shape.end === 'never') {
      db.tx((sqlite) => failMessageRun(sqlite, turnId, 'not_ready', at))
      return id
    }
    const runId = `run-${agentId}-${id}`
    const ref = { agentId, sessionId, runId, turnId }
    const { end, text, tools, cut } = shape
    const target = { providerId: 'p', model: 'm', windowTokens: null }
    const spec = {
      ...{ runId, turnId, input: `asked ${id}`, persona: '', instructions: '', effort: null },
      ...{ targets: [target], signal: new AbortController().signal },
    }
    const agent = getScoreAgent(db.sqlite, agentId)!
    db.tx((sqlite) => {
      admitTurn(sqlite, { ref, spec }, { agent, roomId, jobId }, at)
      for (const [i, count] of tools.entries()) {
        const step = i + 1
        const calls = Array.from({ length: count }, (_, call) => ({
          ...{ callId: `${id}-${step}-${call + 1}`, name: 'read_file', args: { path: id } },
        }))
        addEntry(sqlite, { ...ref, role: 'assistant', text: '', step, calls }, tick())
        for (const [k, { callId }] of calls.entries()) {
          if (cut && step === tools.length && k === calls.length - 1) continue
          const result = { step, call: k + 1, callId, ok: true, text: `result ${callId}` }
          addResult(sqlite, { ...ref, ...result }, tick())
        }
      }
      if (text === null) return
      const said = `${text} (${id})`
      // Of a call that was broken off, only the chat has the text; the end of the run stores it.
      if (end === 'completed' || tools.length > 0)
        addEntry(sqlite, { ...ref, role: 'assistant', text: said, step: tools.length + 1 }, tick())
      else appendRunMessage(sqlite, runId, said, tick())
    })
    await finishRun(ingest, runId, { status: end, code: null, leftOutTurns: 0 })
    events.push({ id, shape, covers: null, at, undone: false, forgotten: false })
    return id
  }

  /** A summary of everything up to the end of that turn, as RT.R4-3 stores it. */
  const summary = (id: string, covers: string): void => {
    const at = tick()
    const run = rows(
      db,
      'SELECT id FROM runs WHERE session_id = ? ORDER BY rowid DESC',
      sessionId,
    )[0]!
    db.sqlite
      .prepare(
        `INSERT INTO score_entries (agent_id, session_id, seq, run_id, role, parts, covers_to, created_at)
         SELECT ?1, ?2, MAX(seq) + 1, ?3, 'summary', ?4, MAX(seq) FILTER (WHERE turn_id = ?5), ?6
         FROM score_entries WHERE agent_id = ?1 AND session_id = ?2`,
      )
      .run(
        agentId,
        sessionId,
        run['id']!,
        JSON.stringify([{ kind: 'text', text: `summary ${id}` }]),
        turnOf(covers),
        at,
      )
    events.push({ id, shape: null, covers, at, undone: false, forgotten: false })
  }

  const scopeOf = (sqlite: DatabaseSync, id: string) => {
    const anchor = rewindableMessage(sqlite, roomId, id)
    const scope = rewindScope(sqlite, roomId, anchor)
    const mine = scope.agents.find((agent) => agent.agentId === agentId)
    return { anchor, scope, mine, turns: mine?.turns ?? 0, sinceMs: Date.parse(anchor.createdAt) }
  }
  const rewind = (ask: { turns: number; sinceMs: number; dryRun?: boolean }, now = tick()) =>
    db.tx((sqlite) => rewindScoreSession(sqlite, { agentId, sessionId, ...ask }, now))

  /** Goes back to just before that message, as the route does, and checks every promise of the function on the way. */
  const undo = (id: string, crash: Crash = 'no') => {
    const { anchor, scope, mine, turns, sinceMs } = db.read((sqlite) => scopeOf(sqlite, id))
    expect(scope.blocked).toBe(null)
    const after = events.filter((event) => event.shape && event.at >= anchor.createdAt)
    expect(turns).toBe(after.filter((event) => !event.forgotten).length)
    if (mine) {
      expect(mine.sessionId).toBe(sessionId)
      const before = withoutMarks(db)
      const marked = marks(db, sessionId)
      expect(rewind({ turns, sinceMs, dryRun: true })).toEqual({ status: 'ready' })
      expect(marks(db, sessionId)).toEqual(marked)
      const done = rewind({ turns, sinceMs })
      expect(done).toMatchObject({ status: 'rewound', turnsUndone: turns })
      const first = events.indexOf(after.find((event) => !event.forgotten)!)
      for (const event of events.slice(first)) event.undone = true
      if (crash === 'then again') {
        const now = marks(db, sessionId)
        expect(rewind({ turns, sinceMs, dryRun: true })).toEqual({ status: 'ready' })
        expect(rewind({ turns, sinceMs })).toEqual(done)
        expect(marks(db, sessionId)).toEqual(now)
      }
      expect(withoutMarks(db)).toEqual(before)
      if (crash === 'then on') return
      for (const event of after) event.forgotten = true
    }
    const now = tick()
    db.tx((sqlite) => {
      markRunsRewound(sqlite, roomId, jobOfMessage(sqlite, anchor), agentId, anchor.createdAt, now)
      const version = { roomId, anchor, mode: 'delete' as const, scoreOnly: false }
      createVersion(sqlite, { ...version, rewound: [], skipped: [] }, now)
    })
  }

  /** The messages the person can still go back to, oldest first. */
  const mine = (): string[] =>
    rows(
      db,
      `SELECT id FROM messages WHERE room_id = ? AND author_kind = 'you' AND deleted_at IS NULL ORDER BY created_at`,
      roomId,
    ).map((row) => String(row['id']))

  /** What the model gets once summaries count (RT-runtime.md 8.1): the newest live one, and what it doesn't cover. */
  const read = (): Row[] =>
    rows(
      db,
      `WITH live AS (SELECT * FROM score_entries WHERE agent_id = ? AND session_id = ? AND rewound_at IS NULL),
         newest AS (SELECT seq, covers_to FROM live WHERE role = 'summary' ORDER BY seq DESC LIMIT 1)
       SELECT role, parts FROM live WHERE seq = (SELECT seq FROM newest)
         OR (role != 'summary' AND seq > COALESCE((SELECT covers_to FROM newest), 0)) ORDER BY role != 'summary', seq`,
      agentId,
      sessionId,
    )
  return {
    ...{ db, ingest, agentId, roomId, jobId, sessionId, events },
    ...{ say, answer, summary, scopeOf, rewind, undo, mine, read, tick },
    marks: () => marks(db, sessionId, agentId),
    /** Message and turn at once. */
    turn: (id: string, shape?: Shape) => answer(say(id), shape),
  }
}
export type Chat = ReturnType<typeof chatOn>
