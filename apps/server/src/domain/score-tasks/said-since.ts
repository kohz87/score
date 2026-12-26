import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Opening } from './opening.ts'
import { SAYS } from './states.ts'

// What was said on a task since its work last began, for its next opening (RT.R5-5; answers and comments with RT.U5-6).

const COMMENTS = 20
const Lines = z.array(
  z.object({ n: z.int(), kind: z.string(), author: z.string(), text: z.string() }),
)

/** `goesOn`: the next try goes on in the context of the last one, which has the older comments and results already. */
export function saidSince(
  sqlite: DatabaseSync,
  id: string,
  goesOn: boolean,
): Pick<Opening, 'changes' | 'answer' | 'comments' | 'earlier'> {
  const lines = Lines.parse(
    sqlite
      .prepare('SELECT n, kind, author, text FROM score_task_activity WHERE task_id = ? ORDER BY n')
      .all(id),
  )
  const begun = lines.findLast(({ kind }) => kind === 'begin')?.n ?? 0
  const last = lines.findLast(({ kind }) =>
    ['begin', 'request_changes', 'reopen', 'restart', 'unblock', 'answer'].includes(kind),
  )
  const asked = lines.findLast(
    ({ kind, n }) => ['fail', 'finish'].includes(kind) && n < (last?.n ?? 0),
  )
  const comments = lines
    .filter(({ kind, n }) => kind === 'comment' && (!goesOn || n > begun))
    .slice(-COMMENTS)
    .map(({ author: by, text }) => ({ by, text }))
  return {
    comments,
    earlier:
      goesOn || !begun ? null : (lines.findLast(({ kind }) => kind === 'finish')?.text ?? null),
    changes:
      (last?.kind === 'request_changes' || last?.kind === 'restart') &&
      last.author === 'you' &&
      last.text !== SAYS[last.kind]
        ? last.text
        : null,
    answer:
      last?.kind === 'answer' && last.text !== SAYS.answer
        ? { question: asked?.text ?? null, text: last.text, by: last.author }
        : null,
  }
}
