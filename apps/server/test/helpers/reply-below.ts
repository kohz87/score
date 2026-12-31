import type { Message } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { attachRunMessage } from '../../src/domain/message-runs.ts'
import { giveMessage } from '../../src/domain/turn-messages.ts'
import { messageFromRow, storeMessage } from '../../src/domain/rooms.ts'
import { insertRoom } from '../../src/domain/rooms-write.ts'
import type { DomainEventDraft } from '../../src/hub/ingest.ts'
import { insertCodingAgent } from '../../src/runtimes/coding/store.ts'
import { setup } from './test-db.ts'

type Apply = (sqlite: DatabaseSync, now: string) => DomainEventDraft[]
const AGENT = 'coder'

/** A database with a coding agent, whose turns a test writes itself: no program, no server. Times stand still now and then. */
export async function openReplies() {
  const { db } = setup()
  let ms = Date.parse('2026-12-29T06:00:00.000Z')
  let calls = 0
  const tick = () => new Date((ms += [1, 0, 0, 7, 0][calls++ % 5]!)).toISOString()
  insertCodingAgent(db.sqlite, {
    ...{ id: AGENT, name: AGENT, role: '', runtime: 'claude-code', workspace: '/tmp' },
    ...{ permission: 'read-only', model: null, createdAt: tick() },
    style: { color: '#19C39A', shape: 'hexagon' },
  })
  let turns = 0
  let room = ''
  let opened: DomainEventDraft[] = []
  const write = (apply: Apply) => db.tx((sqlite) => apply(sqlite, tick()))
  const read = <T>(look: (sqlite: DatabaseSync) => T): T => db.read(look)

  const say = (id: string, text: string) =>
    write((sqlite, now) => {
      const drafts = storeMessage(
        sqlite,
        {
          ...{ id, roomId: room, author: { kind: 'you' }, to: [AGENT], refs: [], streaming: false },
          ...{ parts: [{ kind: 'text', text }], createdAt: now },
        },
        now,
      )
      giveMessage(
        sqlite,
        {
          ...{ parentMessageId: id, roomId: room, agentId: AGENT, chainId: id, hop: 0 },
          ...{ input: text, agents: [AGENT] },
        },
        now,
      )
      return drafts
    })

  return {
    write,
    read,
    /** The chat from top to bottom. */
    chat: (): Message[] =>
      db.sqlite
        .prepare(
          'SELECT * FROM messages WHERE room_id = ? AND deleted_at IS NULL ORDER BY created_at, id',
        )
        .all(room)
        .map(messageFromRow),
    opening: () => opened,
    newest: (turnId: string) =>
      db.sqlite.prepare('SELECT message_id AS id FROM message_runs WHERE turn_id = ?').get(turnId)![
        'id'
      ],
    /** A new chat in which the agent has begun to work. */
    async turn() {
      turns += 1
      room = `room-${turns}`
      const runId = `run-${turns}`
      write((sqlite, now) => {
        const members = [AGENT]
        insertRoom(sqlite, { id: room, name: room, kind: 'room', leadAgentId: AGENT, members }, now)
        return []
      }) // prettier-ignore
      say(`${room}-first`, 'Please begin.')
      const turnId = String(
        db.sqlite.prepare('SELECT turn_id AS id FROM message_runs WHERE room_id = ?').get(room)![
          'id'
        ],
      )
      opened = write((sqlite, now) => {
        sqlite
          .prepare(
            `INSERT INTO runs (id, profile, origin, score_turn_id, status, started_at, updated_at, runtime)
             VALUES (?, ?, 'score', ?, 'running', ?, ?, 'claude-code')`,
          )
          .run(runId, AGENT, turnId, now, now)
        const drafts = attachRunMessage(sqlite, turnId, runId, now)
        sqlite.prepare("UPDATE message_runs SET work_copy = '/tmp' WHERE turn_id = ?").run(turnId)
        return drafts
      })
      let asked = 0
      return {
        ...{ runId, turnId },
        ask: async (text: string) => say(`${room}-ask-${(asked += 1)}`, text),
        tool(sqlite: DatabaseSync, seq: number, preview: string): DomainEventDraft[] {
          sqlite
            .prepare(
              `INSERT INTO tool_calls (run_id, seq, tool, preview, status, started_at, call_id)
               VALUES (?, ?, 'Bash', ?, 'running', ?, ?)`,
            )
            .run(runId, seq, preview, tick(), `call-${seq}`)
          return []
        },
        endTools: (sqlite: DatabaseSync) =>
          void sqlite
            .prepare("UPDATE tool_calls SET status = 'ok' WHERE run_id = ? AND status = 'running'")
            .run(runId),
        /** Score starts again: what it held back of a text is sealed with a key that is gone. */
        reopen: () =>
          void db.sqlite
            .prepare("UPDATE message_runs SET pending = 'AAAA' WHERE turn_id = ? AND pending != ''")
            .run(turnId),
      }
    },
    close: () => db.close(),
  }
}
export type Replies = Awaited<ReturnType<typeof openReplies>>
