import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { originalOfKey } from '../hermes-copy/map-task.ts'
import type { KanbanTaskFact } from '../reports-types.ts'
import { NEEDS_PERSON } from './needs.ts'

const Row = z.object({
  ...{ id: z.string(), title: z.string(), assignee: z.string().nullable() },
  ...{ status: z.string(), originKey: z.string().nullable() },
  ...{ createdAt: z.iso.datetime(), completedAt: z.iso.datetime() },
})
const Line = z.object({ n: z.int(), kind: z.string(), at: z.iso.datetime() })

/**
 * The tasks of Score's own board that were finished in [from, to] (epoch ms), as Reports reads Hermes' (RT.U1-36). `counted`:
 * ids of the tasks that Hermes finished itself; a copy of one of them is the same task and stays out.
 */
export function finishedTasks(
  sqlite: DatabaseSync,
  { from, to }: { from: number; to: number },
  counted: ReadonlySet<string>,
): (KanbanTaskFact & { title: string })[] {
  const lines = sqlite.prepare(
    `SELECT n, kind, at FROM score_task_activity
     WHERE task_id = ? AND kind IN ('finish', 'request_review', 'request_changes', 'complete', 'reopen') ORDER BY n`,
  )
  return z
    .array(Row)
    .parse(
      sqlite
        .prepare(
          `SELECT id, title, assignee, status, origin_key AS originKey, created_at AS createdAt, completed_at AS completedAt
           FROM score_tasks WHERE completed_at >= ? AND completed_at <= ? ORDER BY completed_at, n`,
        )
        .all(new Date(from).toISOString(), new Date(to).toISOString()),
    )
    .filter(({ originKey }) => !counted.has(originalOfKey(originKey ?? '')?.id ?? ''))
    .map(({ id, title, assignee, status, createdAt, completedAt }) => {
      const said = z.array(Line).parse(lines.all(id))
      return {
        ...{ id, title, assignee, status, hasParents: false },
        ...{ createdAt: Date.parse(createdAt), completedAt: Date.parse(completedAt) },
        // Work that ended was looked at only where somebody then took it or sent it back: a step of a plan goes on by itself.
        events: said.flatMap(({ n, kind, at }, index): KanbanTaskFact['events'] => {
          const event = (name: string) => [{ id: n, kind: name, at: Date.parse(at), actor: null }]
          if (kind === 'complete') return event('completed')
          if (kind === 'request_changes') return event('changes_requested')
          // Put back in To do instead of taken: sent back too. What was blocked or taken before is only opened again.
          if (kind === 'reopen')
            return ['finish', 'request_review'].includes(said[index - 1]?.kind ?? '')
              ? event('changes_requested')
              : []
          return ['complete', 'request_changes', 'reopen'].includes(said[index + 1]?.kind ?? '')
            ? event('review_requested')
            : []
        }),
      }
    })
}

/** The tasks that need the person now, as Reports reads a blocked one of Hermes': since when, for its share of waiting. */
export const waitingNow = (sqlite: DatabaseSync): (KanbanTaskFact & { title: string })[] =>
  z
    .array(Row.extend({ completedAt: z.null(), n: z.int(), at: z.iso.datetime() }))
    .parse(
      sqlite
        .prepare(
          `SELECT id, title, assignee, status, origin_key AS originKey, created_at AS createdAt, NULL AS completedAt,
             (SELECT max(n) FROM score_task_activity WHERE task_id = t.id) AS n,
             (SELECT at FROM score_task_activity WHERE task_id = t.id ORDER BY n DESC LIMIT 1) AS at
           FROM score_tasks t WHERE ${NEEDS_PERSON} ORDER BY t.n`,
        )
        .all(),
    )
    .map(({ id, title, assignee, createdAt, n, at }) => ({
      ...{ id, title, assignee, status: 'blocked', hasParents: false, completedAt: null },
      createdAt: Date.parse(createdAt),
      events: [{ id: n, kind: 'blocked', at: Date.parse(at), actor: null }],
    }))

/** The tasks Hermes finished itself, whenever that was. */
export const finishedInHermes = (
  tasks: readonly Pick<KanbanTaskFact, 'id' | 'status' | 'completedAt'>[],
): Set<string> =>
  new Set(
    tasks
      .filter(
        ({ status, completedAt }) =>
          completedAt !== null && (status === 'done' || status === 'archived'),
      )
      .map(({ id }) => id),
  )
