import { chooseMain, mainAgent } from '../../src/domain/main-agent/main.ts'
import { GIVE_TOOLS } from '../../src/domain/main-agent/give.ts'
import { deleteMessage } from '../../src/domain/rooms.ts'
import { HttpError } from '../../src/errors.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { TASK_MAKE_TOOLS } from '../../src/mcp/handlers/tasks.ts'
import type { Caller, HandlerDeps, OwnTool } from '../../src/mcp/handlers/types.ts'
import { AGENTS, type Running } from '../domain/exchange-harness.ts'
import { storeProfile } from '../engines/engines-helpers.ts'
import { taskWorld } from '../score/tasks-at-work-helpers.ts'

// The world of the tasks, with `lead` as the main agent of Score's own runtime.

export function homeWorld() {
  const w = taskWorld()
  const { sqlite } = w.db
  for (const id of AGENTS) {
    storeProfile(w.db, id, 'score')
    sqlite
      .prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)')
      .run(id, JSON.stringify({ name: id, role: `The ${id}`, runtime: 'score' }))
  }
  w.db.tx((tx) => chooseMain(tx, 'lead', w.tick()))
  const home = mainAgent(sqlite)!
  const call = async (
    tool: OwnTool,
    turn: Running,
    args: object,
  ): Promise<{ id: string; startsByItself: boolean } | string> => {
    const caller = {
      ...{ agentId: turn.agentId, via: 'engine', runId: turn.runId, reply: 'r' },
      assertOpen: () => undefined,
    } as Caller
    const deps = { ingest: w.ingest } as unknown as HandlerDeps
    try {
      return (await tool.run(caller, args, deps)) as { id: string; startsByItself: boolean }
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      return error.code
    }
  }
  return {
    ...w,
    home,
    /** The main agent gives work out in this turn; the answer is the refusal's code. */
    give: (turn: Running, args: object) => call(GIVE_TOOLS[0]!, turn, args),
    /** Whoever leads the job of this turn makes a task in it (`tasks.create`). */
    make(turn: Running, args: object) {
      new McpAccessStore(w.db).patch(turn.agentId, { enabled: true, writesEnabled: true })
      return call(TASK_MAKE_TOOLS[0]!, turn, args)
    },
    remove: (messageId: string) =>
      w.db.tx((tx) => deleteMessage(tx, home.roomId, messageId, w.tick())),
    leads: () => w.active().find((turn) => turn.agentId === 'lead'),
    /** The turns of the main agent that tell it something, oldest first. */
    told: () =>
      sqlite
        .prepare(
          "SELECT input, hop, chain_id, job_id, state FROM message_runs WHERE agent_id = 'lead' AND input LIKE 'This is what came of%' ORDER BY rowid",
        )
        .all() as { input: string; hop: number; chain_id: string; job_id: string; state: string }[],
  }
}
export type HomeWorld = ReturnType<typeof homeWorld>
