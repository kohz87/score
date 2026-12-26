import type { TaskNeed, TaskSummary } from '@score/contract'
import { z } from 'zod'
import type { TaskRow } from './rows.ts'
import { badgeOf, columnOf, STOPPED } from './states.ts'

// What a task needs from the person, and where it stands because of that (RT.U5-6). Whatever stands in Needs you has a reason and
// a button (`NEED_BUTTONS`); whatever needs nothing isn't there.

export const ASKS_START = ['outside', 'rule', 'chain', 'origin'] as const
export type AsksStart = (typeof ASKS_START)[number]

const WHY_START: Readonly<Record<AsksStart, string>> = {
  outside: 'An agent read something from outside before giving this, so you are asked first.',
  rule: 'You want to be asked before work is given out.',
  chain: 'Agents have passed this work on many times by now. Look whether it should go on.',
  origin: 'No person began the work that this was made in.',
}
const WHY: Readonly<Record<Exclude<TaskNeed['kind'], 'start'>, string>> = {
  question: 'It has a question for you.',
  partly: 'Only a part of it is done.',
  couldnt: 'It couldn’t be done.',
  failed: 'The work broke off.',
  unclear: 'The work ended, and nobody said whether it is done.',
  check: 'It is done. You wanted to look at the result.',
  problem: 'It can’t go on until something changes.',
  late: 'Its time passed, and Score couldn’t start it then.',
}

/** The person made it themselves, of something they passed on from another app. */
const PASSED_ON = 'Words from another app are in it. Read all of it, then start it.'

type Facts = Pick<
  TaskRow,
  | 'status'
  | 'origin'
  | 'asks_start'
  | 'need'
  | 'choices'
  | 'asks_giver'
  | 'waits'
  | 'note'
  | 'late_at'
>
const waitsForStart = (row: Facts): row is Facts & { asks_start: AsksStart } =>
  row.asks_start !== null && (row.status === 'todo' || row.status === 'scheduled')

/** The same rule for rows, as SQL: exactly those for which `needOf` has an answer (`taskNeedsPerson` for the pages). */
const PARTS = {
  blocked: "status = 'blocked' AND asks_giver = 0",
  review: "status = 'review' AND asks_giver = 0",
  start: "asks_start IS NOT NULL AND status IN ('todo', 'scheduled')",
}
export const NEEDS_PERSON = `(${Object.values(PARTS)
  .map((part) => `(${part})`)
  .join(' OR ')})`
/** Each part alone, for a look that must go by an index. */
export const NEEDS_PARTS = Object.entries(PARTS)

/** Null: nothing. A row from before 0159 has no kind of its own. `from`: where the words from outside came to its giver. */
export function needOf(
  row: Facts,
  from: { folders?: readonly string[]; newChatWith?: string | undefined } = {},
): TaskNeed | null {
  if (waitsForStart(row))
    return {
      ...{
        kind: 'start',
        why: row.origin === 'person' ? PASSED_ON : WHY_START[row.asks_start],
        choices: [],
        asks: row.asks_start,
      },
      ...(row.asks_start === 'outside' && from.folders?.length
        ? { folders: [...from.folders] }
        : {}),
      ...(row.asks_start === 'outside' && from.newChatWith
        ? { newChatWith: from.newChatWith }
        : {}),
    }
  if ((row.status !== 'blocked' && row.status !== 'review') || row.asks_giver) return null
  const kind =
    row.late_at !== null ? 'late' : (row.need ?? (row.status === 'review' ? 'check' : 'problem'))
  return {
    kind,
    why: WHY[kind],
    choices: z.array(z.string()).parse(JSON.parse(row.choices ?? '[]')),
  }
}

export function columnOfRow(row: Facts): TaskSummary['column'] {
  if (waitsForStart(row)) return 'needs_you'
  // Its question is with the agent that gave it, so the work goes on without the person.
  return row.asks_giver ? 'working' : columnOf(row.status)
}

export function badgeOfRow(row: Facts, openKeys: readonly string[]): TaskSummary['badge'] {
  if (waitsForStart(row)) return { kind: 'needs_you', label: 'Waits for your Start' }
  if (row.asks_giver) return { kind: 'asks_giver', label: 'Asks the agent that gave it' }
  if (row.waits) return { kind: 'waits_for_work', label: 'Waits for work it gave out' }
  if (row.status === 'todo' && row.note === STOPPED && !openKeys.length)
    return { kind: 'stopped', label: 'Stopped' }
  return badgeOf(row.status, openKeys)
}
