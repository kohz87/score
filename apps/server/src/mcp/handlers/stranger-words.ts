import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  carryStrangers,
  meetStrangers,
  NO_MEMORY,
  strangersReached,
  STRANGERS_SAID,
  type Reached,
  type StrangerWords,
} from '../../domain/connector-sign-in/strangers.ts'
import { HttpError } from '../../errors.ts'
import { isMemory } from '../../knowledge/memory/places.ts'
import { parseNotePath } from '../../knowledge/note.ts'
import type { Caller, OwnTool } from './types.ts'

// Score's own tools carry words from one chat to the next (RT.R3-10c). What a tool reads is looked at here, for both ways in;
// what it writes is marked in the transaction of the write (`rights.ts`, and `assertMayWriteNote` for notes).

export const reachedBy = (caller: Caller): Reached =>
  caller.via === 'engine' ? { runId: caller.runId } : { agentId: caller.agentId }

const Id = z.object({ id: z.string() })
const Paths = z.object({ items: z.array(z.object({ path: z.string() })) })
const notes = (paths: readonly string[]): StrangerWords[] =>
  paths.map((id) => ({ kind: 'note', id }))

/** What each answer shows. A list shows names and the newest words. */
const SHOWN: Readonly<
  Record<string, (answer: unknown, args: unknown, sqlite: DatabaseSync) => StrangerWords[]>
> = {
  'rooms.list': (answer, _, sqlite) =>
    z
      .object({ rooms: z.array(Id) })
      .parse(answer)
      .rooms.flatMap(({ id }) => {
        // The message whose first words `rooms.list` gives.
        const row = sqlite
          .prepare(
            'SELECT job_id AS id FROM messages WHERE room_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1',
          )
          .get(id)
        const job = Id.safeParse(row)
        return job.success ? [{ kind: 'job' as const, id: job.data.id }] : []
      }),
  'tasks.list': (answer) =>
    z
      .object({ tasks: z.array(Id) })
      .parse(answer)
      .tasks.map(({ id }) => ({ kind: 'task', id })),
  'knowledge.search': (answer) => notes(Paths.parse(answer).items.map(({ path }) => path)),
  'knowledge.read': (answer) => notes([z.object({ path: z.string() }).parse(answer).path]),
  'boards.read': (_, args) => [
    { kind: 'board', id: z.object({ board: z.string() }).parse(args).board },
  ],
  // The answer repeats a text that somebody else set meanwhile.
  'boards.change': (_, args) => [
    { kind: 'board', id: z.object({ board: z.string() }).parse(args).board },
  ],
  'apps.read': (_, args) => [{ kind: 'app', id: z.object({ app: z.string() }).parse(args).app }],
}

/** An answer with words of strangers says so, and whoever gets it is marked before. */
export function meetIn<T extends object>(
  sqlite: DatabaseSync,
  who: Reached,
  { answer, things }: { answer: T; things: readonly StrangerWords[] },
): T {
  if (!meetStrangers(sqlite, who, things)) return answer
  const before = 'notice' in answer && typeof answer.notice === 'string' ? ` ${answer.notice}` : ''
  return { ...answer, notice: `${STRANGERS_SAID}${before}` }
}
export const meetNotes = <T extends object>(
  sqlite: DatabaseSync,
  who: Reached,
  answer: T,
  paths: readonly string[],
): T => meetIn(sqlite, who, { answer, things: notes(paths) })

export function minding(tool: OwnTool): OwnTool {
  const shown = SHOWN[tool.name]
  if (!shown) return tool
  return {
    ...tool,
    async run(caller, args, deps) {
      const answer = await tool.run(caller, args, deps)
      return deps.db.tx((sqlite) =>
        meetIn(sqlite, reachedBy(caller), {
          answer: answer as object,
          things: shown(answer, args, sqlite),
        }),
      )
    },
  }
}

/** For the moment a note is written: nothing of strangers goes into the memory of an agent, and anywhere else the note is marked. */
export function assertMayWriteNote(sqlite: DatabaseSync, who: Reached, path: string): void {
  if (!strangersReached(sqlite, who)) return
  const id = parseNotePath(path)
  if (isMemory(sqlite, id)) throw new HttpError(403, 'strangers', NO_MEMORY)
  carryStrangers(sqlite, who, { kind: 'note', id })
}
