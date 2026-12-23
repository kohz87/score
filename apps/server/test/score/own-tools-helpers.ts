import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { createApps } from '../../src/apps/apps.ts'
import { createBoards } from '../../src/domain/boards/boards.ts'
import { insertRoom } from '../../src/domain/rooms.ts'
import { KnowledgeAgentApi } from '../../src/knowledge/agent-api.ts'
import { KnowledgeVault } from '../../src/knowledge/vault.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import type { HandlerDeps } from '../../src/mcp/handlers/types.ts'
import { createMcpServer } from '../../src/mcp/tools.ts'
import { allow } from '../../src/runtimes/score/tools/allowed.ts'
import type { AskPerson } from '../../src/runtimes/score/tools/ask-person.ts'
import { createOwnTools } from '../../src/runtimes/score/tools/own-tools.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import { upsertSession } from '../../src/runtimes/score/transcript.ts'
import { AT, copyOf, rows } from './engine-helpers.ts'

// Score's own tools on one database with a knowledge base of its own, called by an open run of `builder` and over MCP.

export const RUN = 'sr_1'
export const GUIDE = 'An app is one HTML file.'
const PLACE = { sandbox: 'docker', network: false, folder: '/work/example' } as const

/** An open run of the agent in its Direct chat. */
export function openTurn(db: ScoreDb, runId = RUN, agentId = 'builder') {
  const roomId = `direct-${agentId}`
  const jobId = String(rows(db, 'SELECT id FROM jobs WHERE room_id = ?', roomId)[0]!['id'])
  const sessionId = `s-${agentId}`
  db.tx((sqlite) => {
    sqlite
      .prepare(
        `INSERT INTO runs (id, profile, origin, score_turn_id, session_id, status, started_at, updated_at, runtime)
         VALUES (?, ?, 'score', ?, ?, 'running', ?, ?, 'score')`,
      )
      .run(runId, agentId, `turn-${runId}`, sessionId, AT, AT)
    upsertSession(sqlite, { agentId, sessionId, roomId, jobId }, AT)
  })
  return { runId, agentId, roomId, jobId, turnId: `turn-${runId}` }
}

let calls = 0
/** What the gate gives for a call of one of Score's own tools. */
export function permission(name: string, args: Record<string, unknown>, over: object = {}) {
  const facts = {
    call: { tool: 'own' as const, name, args },
    place: PLACE,
    digest: 'a'.repeat(64),
    // Each call in a reply of its own.
    requestId: `${RUN}:${++calls}:1`,
    runId: RUN,
    agentId: 'builder',
  }
  return allow({ ...facts, ...over })
}

export async function ownWorld(options: { askPerson?: Pick<AskPerson, 'ask'> } = {}) {
  const { db, ingest } = copyOf()
  const dir = mkdtempSync(join(tmpdir(), 'score-own-tools-'))
  const vault = new KnowledgeVault({
    vault: join(dir, 'vault'),
    db,
    watch: false,
    emit: () => undefined,
  })
  await vault.start()
  const clock = () => Date.parse(AT)
  const access = new McpAccessStore(db, clock)
  db.tx((sqlite) => {
    const room = (id: string, members: string[]) =>
      insertRoom(sqlite, { id, name: id, kind: 'room', leadAgentId: 'lead', members }, AT)
    room('plans', ['lead', 'builder'])
    room('notes', ['lead', 'builder', 'reviewer'])
    room('secret', ['lead', 'reviewer'])
  })
  access.patch('builder', { enabled: true, writesEnabled: true })
  const boards = createBoards({ db, ingest })
  const apps = createApps({ db, ingest, media: null as never, workspaces: null as never, clock })
  const handlers: HandlerDeps = {
    db,
    access,
    ingest: { submit: (observation) => ingest.submit(observation) },
    port: { taskAction: vi.fn(() => Promise.reject(new Error('no task is touched here'))) },
    knowledge: new KnowledgeAgentApi(vault, db, clock),
    boards,
    apps: { store: apps, guide: GUIDE },
    clock,
  }
  const errors: unknown[] = []
  const runner = createOwnTools({
    handlers,
    askPerson: options.askPerson ?? { ask: () => Promise.reject(new Error('nobody is asked')) },
    toolText: (bytes) => toolText(bytes, (text) => text),
    onError: (error) => errors.push(error),
  })
  const turn = openTurn(db)
  return {
    ...{ db, ingest, vault, access, handlers, boards, apps, errors, turn, runner },
    /** The engine's way in. */
    own: (name: string, args: Record<string, unknown> = {}, signal?: AbortSignal) =>
      runner.run(permission(name, args), signal ?? new AbortController().signal),
    /** The way in of Hermes and Codex, without a socket. */
    async mcp(name: string, args: Record<string, unknown> = {}) {
      const server = createMcpServer('builder', handlers)
      const [there, here] = InMemoryTransport.createLinkedPair()
      await server.connect(there)
      const client = new Client({ name: 'test', version: '1' })
      await client.connect(here)
      const result = await client.callTool({ name, arguments: args })
      await client.close()
      const text = (result.content as { text: string }[])[0]!.text
      return { state: result.isError === true ? 'error' : 'ok', text }
    },
    posts: () =>
      rows(db, 'SELECT room_id, author_kind, author_agent_id, "to", parts FROM messages').map(
        (row) => JSON.stringify(row).replace(String.raw`,\"via\":\"mcp\"`, ''),
      ),
    slots: () => ({
      posts: rows(db, 'SELECT agent_id, tool FROM mcp_posts'),
      notes: rows(db, 'SELECT agent_id FROM knowledge_agent_writes'),
    }),
    async notes() {
      const { notes, folders } = await vault.tree()
      const read = async (path: string) => [path, (await vault.readNote(path)).body] as const
      return { folders, notes: await Promise.all(notes.map(({ path }) => read(path))) }
    },
    async close() {
      await vault.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
export type OwnWorld = Awaited<ReturnType<typeof ownWorld>>
