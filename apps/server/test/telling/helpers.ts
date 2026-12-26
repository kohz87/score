import { TELL_TOOLS } from '../../src/mcp/handlers/tell.ts'
import type { Caller, HandlerDeps } from '../../src/mcp/handlers/types.ts'
import type { TellPhone } from '../../src/domain/telling/phone.ts'
import { noteTyped, type Typed } from '../../src/domain/telling/typed.ts'
import { HttpError } from '../../src/errors.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { assertMayTell, putTell, setWriter, stateOfTell } from '../../src/telegram/tells.ts'
import { AGENTS, type Running } from '../domain/exchange-harness.ts'
import { hermesDetail } from '../engines/engine-change-helpers.ts'
import { insertRow } from '../db-helpers.ts'
import { homeWorld } from '../main-agent/helpers.ts'

// `person.tell` over the real tables of rooms, tasks and the bot (decision 231). `lead` is the main agent; nothing sends.

export const ME = 4711
export function tellWorld({ linked = true } = {}) {
  const w = homeWorld()
  const { sqlite } = w.db
  // Whole ones: the message names its agent.
  const detail = sqlite.prepare('UPDATE agents_proj SET detail = ? WHERE id = ?')
  for (const id of AGENTS) detail.run(JSON.stringify({ ...hermesDetail(id), runtime: 'score' }), id)
  if (linked) {
    const at = w.tick()
    insertRow(sqlite, 'telegram_bot', {
      ...{ one: 1, key_sealed: 'x', bot_id: 1, username: 'b', name: 'B', send_since: at },
      ...{ user_id: ME, user_name: 'Sam', linked_at: at },
    })
  }
  const access = new McpAccessStore(w.db)
  const phone: TellPhone = {
    ...{ assertMay: assertMayTell, put: putTell, foldersOf: async () => ['/work'] },
    settled: async (id) => w.db.read((tx) => stateOfTell(tx, id)),
  }
  const deps = { db: w.db, ingest: w.ingest, access, phone } as unknown as HandlerDeps
  const run = async (caller: Caller, args: object): Promise<string> => {
    try {
      const said = (await TELL_TOOLS[0]!.run(caller, args, deps)) as { state: string }
      return said.state
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      return error.code
    }
  }
  /** Noted as `post-message.ts` does it: these are words of the person. */
  const typed = (messageId: string, text: string, by: Typed = {}) =>
    noteTyped(sqlite, { kind: 'message', id: messageId }, text, by, w.tick())
  const own = (messageId: string) =>
    sqlite
      .prepare(
        `INSERT INTO turn_messages (turn_id, message_id, input) SELECT turn_id, ?1, '' FROM message_runs WHERE parent_message_id = ?1`,
      )
      .run(messageId)
  return {
    ...w,
    phone,
    deps,
    /** What the person types into the agent's own chat. Answers with the message. */
    type(agentId: string, text: string): string {
      const id = w.talk(agentId, text)
      own(id)
      typed(id, text)
      return id
    },
    ...{ own, typed },
    list: (agentId: string, may = true) => w.db.tx((tx) => setWriter(tx, { agentId, may })),
    turnOf: (agentId: string): Running => w.active().find((turn) => turn.agentId === agentId)!,
    tell: ({ agentId, runId }: Running, args: object = { text: 'It is done.' }) =>
      run({ agentId, via: 'engine', runId, reply: 'r', assertOpen: () => undefined }, args),
    /** From another program, which names no run. */
    mcp(agentId: string, args: object = { text: 'It is done.' }) {
      access.patch(agentId, { enabled: true, writesEnabled: true })
      return run({ agentId, via: 'mcp' }, args)
    },
    out: () =>
      sqlite
        .prepare(
          'SELECT origin, kind, body, state, room_id, job_id FROM telegram_outbox ORDER BY n',
        )
        .all() as { origin: string; kind: string; body: string; state: string; room_id: string }[],
    tells: () =>
      sqlite.prepare('SELECT * FROM telegram_tells ORDER BY at').all() as Record<string, string>[],
    messages: () =>
      sqlite
        .prepare(`SELECT * FROM messages WHERE instr(parts, '"toTelegram"') > 0 ORDER BY rowid`)
        .all() as Record<string, string>[],
  }
}
export type TellWorld = ReturnType<typeof tellWorld>
