import { shownActions } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { saidAt } from './words.ts'

const TakenSchema = z.array(z.object({ action: z.string(), to: z.string().optional() }))
const RowSchema = z.object({
  ...{ reply: z.string(), round: z.int(), agent_id: z.string(), input: z.string() },
  ...{ actions: z.string().nullable(), message_id: z.string().nullable() },
})
export interface Answer {
  text: string
  round: number
  /** Who starts can change from one round to the next. */
  agentId: string
  /** The message it was; null once that is gone. */
  messageId: string | null
}
const TOLD = /^(?:\{"word": "|The score-goal block has the word “)([0-9a-f]+)["”]/gm
/** The word of the round that the step was in, as its agent was told it at the end. */
const wordIn = (input: string): string => [...input.matchAll(TOLD)].at(-1)?.[1] ?? ''

/**
 * The reply without the very blocks that Score took from it: what was said of the goal in this round, and what was handed on.
 * Whatever else looks like one is the agent's text. `taken`: the actions that were kept with the step.
 */
export function withoutTaken(
  reply: string,
  word: string,
  taken: z.infer<typeof TakenSchema>,
): string {
  const said = saidAt(reply, word)
  const { actions, after } = shownActions(reply, false)
  const isTaken =
    actions.length > 0 &&
    actions.length === taken.length &&
    actions.every((one, n) => one.action === taken[n]!.action && ('to' in one ? one.to : undefined) === taken[n]!.to) // prettier-ignore
  const cuts = [
    ...(said ? [said] : []),
    ...(isTaken
      ? [{ start: reply.indexOf('```score-action'), end: reply.trimEnd().length - after.length }]
      : []),
  ].sort((a, b) => a.start - b.start)
  const left: string[] = []
  let at = 0
  // One can end in the marks that open the other.
  for (const { start, end } of cuts) {
    left.push(reply.slice(at, Math.max(at, start)))
    at = Math.max(at, end)
  }
  return [...left, reply.slice(at)]
    .map((piece) => piece.trim())
    .filter(Boolean)
    .join('\n\n')
}

/**
 * What the agent who starts answered last (decision 256): the newest of its replies that has words of its own. One that was cut
 * off is no answer.
 */
export function answerOf(sqlite: DatabaseSync, goalId: string): Answer | null {
  const replies = sqlite
    .prepare(
      `SELECT s.reply, s.actions, p.round, p.agent_id, s.input,
         (SELECT m.message_id FROM message_runs m WHERE m.turn_id = s.turn_id AND m.agent_id = p.agent_id LIMIT 1) AS message_id
       FROM goal_steps s JOIN goal_parts p ON p.id = s.part_id
       WHERE s.goal_id = ? AND p.parent_id IS NULL AND s.status = 'completed' AND s.reply IS NOT NULL ORDER BY s.n DESC`,
    )
    .iterate(goalId)
  for (const row of replies) {
    const parsed = RowSchema.parse(row)
    const { reply, round, agent_id: agentId, message_id: messageId, input, actions } = parsed
    const taken = TakenSchema.parse(JSON.parse(actions ?? '[]'))
    const text = withoutTaken(reply, wordIn(input), taken)
    if (text) return { text, round, agentId, messageId }
  }
  return null
}
