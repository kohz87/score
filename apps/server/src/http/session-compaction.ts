import { randomUUID } from 'node:crypto'
import {
  AgentSummarySchema,
  ENGINE_CAPABILITIES,
  CompactRequestSchema,
  SessionContextSchema,
  type CompactFailureReason,
  type SessionCompacted,
  type SessionContext,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance, preHandlerHookHandler, onSendHookHandler } from 'fastify'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import {
  agentAtWork,
  chatOfSession,
  runningCompactions,
  sizeStamp,
} from '../domain/coding-context.ts'
import { strangersReached, webReached } from '../domain/connector-sign-in/strangers.ts'
import { assertRoomFree } from '../domain/orchestration/ownership.ts'
import { compactingKey, compactingSessions, rewindingRooms } from '../domain/room-rewinding.ts'
import { workPaused } from '../domain/work/paused.ts'
import { HttpError } from '../errors.ts'
import { isCodingRuntime, runtimeOfAgent } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import type { Ingest } from '../hub/ingest.ts'
import { headSeq } from '../hub/snapshot.ts'
import type { KnowledgeVault } from '../knowledge/vault.ts'
import { suggest } from '../knowledge/memory/suggestions.ts'
import { saveMemoryNote, summaryNote } from '../knowledge/memory-notes.ts'
import { summaryOfTurn } from '../runtimes/score/compact-run.ts'
import { readAgentContext, scoreSessionStamp } from './agent-context.ts'
import { sessionFor, sessionOwner } from '../domain/job-sessions.ts'

const ParamsSchema = z.object({
  agentId: z.string().min(1).max(256),
  sessionId: z.string().min(1).max(256),
})
const CACHE_MS = 30_000

/**
 * Compaction and the context meter of one room session (PLAN 5.36, contract §4 "Agents"): the session is
 * `score-<roomId>-<agentId>` or the Hermes session an imported room continues. The agent's engine does the work (Hermes
 * inside the agent's gateway, through the bridge); this only asks, holds the agent's turns in that room meanwhile, and reports.
 */
export function registerSessionCompactionRoutes(
  app: FastifyInstance,
  deps: {
    port: EnginePort
    db: ScoreDb
    ingest: Ingest
    mutation: { preHandler: preHandlerHookHandler[]; onSend: onSendHookHandler }
    /** Starts the turns that waited for the compaction. */
    redispatch(): void
    clock?: () => number
    /** The vault that receives memory notes (PLAN 8.2); without it none are written. */
    knowledge?: KnowledgeVault
  },
): void {
  const { port, db, ingest, mutation } = deps
  const clock = deps.clock ?? Date.now
  const inflight = new Map<string, string>()
  const compactions = new Map<string, number>()
  const cache = new Map<string, { at: number; stamp: string; value: SessionContext }>()

  /** What may stand in a memory note: nothing of a conversation that words of strangers reached, or that nobody knows. */
  const mayRemember = (
    sqlite: DatabaseSync,
    agentId: string,
    sessionId: string,
  ): 'yes' | 'no' | 'ask' => {
    const jobId = sessionOwner(sqlite, agentId, sessionId)?.jobId ?? null
    if (jobId === null || strangersReached(sqlite, { jobId })) return 'no'
    return webReached(sqlite, { jobId }) ? 'ask' : 'yes'
  }

  /** The summary as a memory note. `held`: it may not become one; `suggested`: the person decides. Never throws: the compaction itself already happened. */
  async function writeMemoryNote(input: {
    agentId: string
    roomId: string
    sessionId: string
    summary: string | undefined
  }): Promise<{ path: string | null; held?: true; suggested?: true }> {
    const vault = deps.knowledge
    if (!vault || !input.summary?.trim()) return { path: null }
    try {
      if (!vault.memoryNotes()) return { path: null }
      const { agentId, sessionId, summary } = input
      const may = db.read((sqlite) => mayRemember(sqlite, agentId, sessionId))
      if (may === 'no') return { path: null, held: true }
      const room = db.read((sqlite) =>
        sqlite.prepare('SELECT name FROM rooms WHERE id = ?').get(input.roomId),
      ) as { name: string } | undefined
      const roomName = room?.name ?? 'Room'
      const note = summaryNote({ agentId, roomName, sessionId, summary, now: clock() })
      if (may === 'yes') return { path: await saveMemoryNote({ vault, db }, agentId, note) }
      const ask = { ...note, agent_id: agentId, kind: 'summary', runId: null } as const
      const at = new Date(clock()).toISOString()
      const waits = db.tx((sqlite) => suggest(sqlite, ask, at))
      return { path: null, ...(waits && { suggested: true }) }
    } catch (error) {
      app.log.warn({ err: error }, 'Couldn’t save a compaction summary as a memory note')
      return { path: null }
    }
  }

  // A Score agent also summarises by itself, in the middle of a turn. The answer to a request comes by here too, and has its
  // note already.
  ingest.onCommitted(async (events) => {
    for (const event of events) {
      if (event.type !== 'session.compacted' || event.data.roomId === null) continue
      const { agentId, roomId, sessionId } = event.data
      const summary = db.read((sqlite) => summaryOfTurn(sqlite, event.data))
      if (summary === null) continue
      compactions.set(sessionId, (compactions.get(sessionId) ?? 0) + 1)
      await writeMemoryNote({ agentId, roomId, sessionId, summary })
    }
  })

  async function resolve(agentId: string, sessionId: string) {
    const agents = z.array(AgentSummarySchema).parse(await port.engines.listAgents())
    const agent = agents.find((item) => item.id === agentId)
    if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    // `score-<roomId>-<agentId>` names the room's session of that agent; in an imported room that continues a Hermes
    // session it stands for that session. The continued session's own id is accepted too.
    const found = db.read((sqlite) => {
      const owner = sessionOwner(sqlite, agentId, sessionId)
      if (!owner) return null
      if (owner.continued) return { roomId: owner.roomId, hermesSession: sessionId }
      return {
        roomId: owner.roomId,
        hermesSession: sessionFor(sqlite, { roomId: owner.roomId, jobId: owner.jobId, agentId }),
      }
    })
    if (found === null) throw new HttpError(404, 'not_found', 'Couldn’t find that conversation.')
    const { roomId, hermesSession } = found
    return { agent, roomId, hermesSession }
  }

  const roomOf = (sqlite: DatabaseSync, jobId: string): string | null => {
    const row = sqlite.prepare('SELECT room_id AS id FROM jobs WHERE id = ?').get(jobId)
    return row ? String(row['id']) : null
  }
  /** The chat behind a coding agent's session; null: another kind of agent. */
  const codingChat = (agentId: string, sessionId: string) =>
    db.read((sqlite) =>
      isCodingRuntime(runtimeOfAgent(sqlite, agentId))
        ? chatOfSession(sqlite, { agentId, sessionId })
        : null,
    )

  function busy(roomId: string, agentId: string): boolean {
    if (rewindingRooms.has(roomId)) return true
    return (
      db.sqlite
        .prepare(
          `SELECT 1 FROM message_runs WHERE room_id = ? AND agent_id = ? AND state IN ('pending', 'active') LIMIT 1`,
        )
        .get(roomId, agentId) !== undefined
    )
  }

  app.get('/api/agents/:agentId/sessions/:sessionId/context', async (request) => {
    const { agentId, sessionId } = ParamsSchema.parse(request.params)
    const { roomId, hermesSession } = await resolve(agentId, sessionId)
    const chat = codingChat(agentId, sessionId)
    // Re-read after every finished turn of this agent in this room and after a compaction.
    const stamp = db.read((sqlite) => {
      const row = sqlite
        .prepare(
          `SELECT count(*) AS n FROM message_runs WHERE room_id = ? AND agent_id = ? AND state IN ('completed', 'failed')`,
        )
        .get(roomId, agentId) as { n: number }
      const own = scoreSessionStamp(sqlite, agentId, hermesSession)
      const size = chat ? sizeStamp(sqlite, chat) : ''
      return `${row.n}:${compactions.get(sessionId) ?? 0}:${own}:${size}`
    })
    // A page that waits for an answer sees here that none will come: after a restart nothing is asked any more.
    const now = {
      now: inflight.has(sessionId)
        ? ('compacting' as const)
        : chat && db.read((sqlite) => agentAtWork(sqlite, chat)),
    }
    // Read before the value: an event after it is applied on top by the client.
    const asOfSeq = db.read((sqlite) => headSeq(sqlite))
    const cached = cache.get(sessionId)
    if (cached && cached.stamp === stamp && clock() - cached.at < CACHE_MS)
      return { asOfSeq, ...cached.value, ...now }
    const totals = await readAgentContext({ port, db }, agentId)
    const reading = await port.engines
      .engineOfRun(null, agentId)
      .sessionContext({ agentId, sessionId: hermesSession })
      .catch(() => null)
    const at = new Date(clock()).toISOString()
    const value = SessionContextSchema.parse(
      reading
        ? {
            window: reading.window > 0 ? reading.window : (totals.contextLength ?? null),
            used: reading.used,
            measuredAt: at,
            model: reading.model || totals.model,
            source: reading.source,
            parts: reading.parts,
            autoCompactAt: reading.autoCompactAt,
            compactions: compactions.get(sessionId) ?? 0,
          }
        : {
            window: totals.contextLength,
            used: totals.tokens ? totals.tokens.input + totals.tokens.output : null,
            measuredAt: totals.tokens ? at : null,
            model: totals.model,
            source: null,
            parts: null,
            autoCompactAt: null,
            compactions: compactions.get(sessionId) ?? 0,
          },
    )
    cache.set(sessionId, { at: clock(), stamp, value })
    return { asOfSeq, ...value, ...now }
  })

  app.post('/api/agents/:agentId/sessions/:sessionId/compact', mutation, async (request, reply) => {
    const { agentId, sessionId } = ParamsSchema.parse(request.params)
    const body = CompactRequestSchema.parse(request.body ?? {})
    const { agent, roomId, hermesSession } = await resolve(agentId, sessionId)
    const compact = port.engines.engineOfRun(null, agentId).compactSession
    const chat = codingChat(agentId, sessionId)
    if (!compact || (agent.engine && !ENGINE_CAPABILITIES[agent.engine].compact))
      throw new HttpError(409, 'unsupported', 'Score can’t compact this agent’s context.')
    db.read((sqlite) => assertRoomFree(sqlite, roomId, 'session.compact'))
    if (inflight.has(sessionId))
      throw new HttpError(409, 'conflict', 'This agent’s context is already being compacted.')
    if (busy(roomId, agentId))
      throw new HttpError(409, 'session_busy', `${agent.name} is busy in this room. Stop it first.`)
    if (chat && db.read((sqlite) => workPaused(sqlite, agentId)))
      throw new HttpError(409, 'paused', `${agent.name} is paused.`)
    // It has one line for all its chats.
    if (chat && db.read((sqlite) => agentAtWork(sqlite, chat)) !== null)
      throw new HttpError(
        409,
        'session_busy',
        `${agent.name} is working. Try again when it has answered.`,
      )
    const commandId = randomUUID()
    const keys = [roomId, ...(chat ? [db.read((sqlite) => roomOf(sqlite, chat.jobId))] : [])].map(
      (room) => compactingKey(room ?? roomId, agentId),
    )
    inflight.set(sessionId, commandId)
    for (const key of keys) compactingSessions.add(key)
    void (async () => {
      let event: SessionCompacted
      const base = {
        commandId,
        agentId,
        sessionId,
        roomId,
        keepRecent: body.keepRecent ?? null,
        memoryNote: null,
      }
      try {
        const result = await compact({
          agentId,
          sessionId: hermesSession,
          ...(body.keepRecent === undefined ? {} : { keepRecent: body.keepRecent }),
          ...(body.keep ? { keep: body.keep } : {}),
        })
        const saved =
          result.status === 'compacted'
            ? await writeMemoryNote({
                agentId,
                roomId,
                sessionId,
                summary: result.summary,
              })
            : { path: null }
        event =
          result.status === 'compacted'
            ? {
                ...base,
                status: 'compacted',
                reason: null,
                before: result.before,
                after: result.after,
                memoryNote: saved.path,
                ...(saved.held && { memoryHeld: true }),
                ...(saved.suggested && { memorySuggested: true }),
                ...(result.shortening && { shortening: result.shortening }),
              }
            : result.status === 'nothing'
              ? { ...base, status: 'nothing', reason: null, before: null, after: null }
              : { ...base, ...result, before: null, after: null }
        if (result.status === 'compacted')
          compactions.set(sessionId, (compactions.get(sessionId) ?? 0) + 1)
      } catch {
        const reason: CompactFailureReason = 'compact_failed'
        event = { ...base, status: 'failed', reason, before: null, after: null }
      } finally {
        for (const key of keys) compactingSessions.delete(key)
        cache.delete(sessionId)
      }
      try {
        await ingest.submit({
          source: 'compaction',
          identity: commandId,
          apply: () => {
            // With its answer: a read in between would say that it is over, and that nothing came of it.
            inflight.delete(sessionId)
            return [{ type: 'session.compacted', data: event }]
          },
        })
        deps.redispatch()
      } catch (error) {
        inflight.delete(sessionId)
        app.log.error({ err: error }, 'Could not report a compaction')
      }
    })()
    return reply.code(202).send({ commandId })
  })

  /** Only the compaction ends, nothing else of the chat. What came of it is told as ever, by `session.compacted`. */
  app.post(
    '/api/agents/:agentId/sessions/:sessionId/compact/stop',
    mutation,
    async (request, reply) => {
      const { agentId, sessionId } = ParamsSchema.parse(request.params)
      await resolve(agentId, sessionId)
      const chat = codingChat(agentId, sessionId)
      const run =
        chat &&
        db
          .read((sqlite) => runningCompactions(sqlite, chat.jobId))
          .find((one) => one.agentId === agentId)
      if (!run) throw new HttpError(409, 'conflict', 'Nothing is being compacted in this chat.')
      await port.engines.engineOfRun(run.runId, agentId).stopRun(run)
      return reply.code(202).send({ ok: true })
    },
  )
}
