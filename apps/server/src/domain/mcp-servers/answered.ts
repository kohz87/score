import {
  ServerAnswerSchema,
  type AnsweredQuestion,
  type CallArgument,
  type NamedThing,
  type ServerAnswer,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { withoutKnownSecrets } from '../../redact.ts'
import {
  isAnswered,
  PatternRow,
  valuesOf,
  wordsOfPattern,
  type QuestionPattern,
} from '../../runtimes/score/tools/answered-question.ts'
import { escapeUnseen } from '../../runtimes/score/tools/card.ts'
import type { ServerQuestion } from '../../runtimes/score/tools/server-question.ts'

// The questions of connectors that a person answered for good (decision 228): the only SQL on `answered_questions`. The database
// takes one only from a card on which the person ticked that, and drops it with a changed tool, another address or a new sign-in
// (0158). It is in no export.

export interface OfTool {
  serverId: string
  name: string
  toolDigest: string
}
const AnswerRow = z
  .string()
  .transform((text): unknown => JSON.parse(text))
  .pipe(ServerAnswerSchema)

/** Keeps it, once; for the write that lets the yes on this card go out. */
export function keepAnswered(
  sqlite: DatabaseSync,
  { serverId, name, toolDigest }: OfTool,
  { approvalId, pattern, answer }: { approvalId: string; pattern: QuestionPattern; answer: ServerAnswer }, // prettier-ignore
  now: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO answered_questions (id, server_id, tool_name, tool_digest, words, answer, approval_id, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (server_id, tool_name, words, answer) DO NOTHING`,
    )
    .run(
      ...([randomUUID(), serverId, name, toolDigest] as const),
      ...([JSON.stringify(pattern), JSON.stringify(answer), approvalId, now] as const),
    )
}

/** The answer that a person gave for good to this very question, with what their card showed for the call; null: ask them. */
export function answeredBefore(
  sqlite: DatabaseSync,
  { serverId, name, toolDigest }: OfTool,
  question: ServerQuestion,
  card: { names: readonly NamedThing[]; args: readonly CallArgument[] },
): { id: string; answer: ServerAnswer } | null {
  const rows = sqlite
    .prepare(
      `SELECT id, words, answer FROM answered_questions
       WHERE server_id = ? AND tool_name = ? AND tool_digest = ? ORDER BY at, id`,
    )
    .all(serverId, name, toolDigest)
  const values = valuesOf(card)
  const found = z
    .array(z.object({ id: z.string(), words: PatternRow, answer: AnswerRow }))
    .parse(rows)
    .find(({ words }) => isAnswered(question, words, values))
  return found ? { id: found.id, answer: found.answer } : null
}

/** Those of a connector, as its page shows them. */
export const answeredOf = (sqlite: DatabaseSync, serverId: string): AnsweredQuestion[] =>
  z
    .array(
      z.object({
        id: z.string(),
        tool_name: z.string(),
        words: PatternRow,
        answer: AnswerRow,
        at: z.string(),
      }),
    ) // prettier-ignore
    .parse(
      sqlite
        .prepare('SELECT * FROM answered_questions WHERE server_id = ? ORDER BY tool_name, at, id')
        .all(serverId),
    )
    .map((row) => ({
      ...{ id: row.id, tool: row.tool_name, at: row.at },
      words: wordsOfPattern(row.words, (text) => escapeUnseen(withoutKnownSecrets(text))),
      answer: Object.values(row.answer).map(String).join(', '),
    }))

/** False: there is none, or it is gone already. */
export const forgetAnswered = (sqlite: DatabaseSync, serverId: string, id: string): boolean =>
  Number(
    sqlite
      .prepare('DELETE FROM answered_questions WHERE server_id = ? AND id = ?')
      .run(serverId, id).changes,
  ) === 1
