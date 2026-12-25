import type { TaskNeed, TaskSummary } from '@score/contract'
import { z } from 'zod'
import type { TaskRow } from './rows.ts'
import { badgeOf, columnOf, STOPPED } from './states.ts'

// What a task needs from the person, and where it stands because of that (RT.U5-6). Whatever stands in Needs you has a reason and
// a button (`NEED_BUTTONS`); whatever needs nothing isn't there.

export const ASKS_START = ['outside', 'rule', 'chain', 'origin'] as const
export type AsksStart = (typeof ASKS_START)[number]

const WHY_START: Readonly<Record<AsksStart, string>> = {
  outside:
    'It was given out after words from the web, mail or other people had been read. Read it before you start it.',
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
}

type Facts = Pick<
  TaskRow,
  'status' | 'asks_start' | 'need' | 'choices' | 'asks_giver' | 'waits' | 'note'
>
const waitsForStart = (row: Facts): row is Facts & { asks_start: AsksStart } =>
  row.asks_start !== null && (row.status === 'todo' || row.status === 'scheduled')

/** Null: nothing. A row from before 0158 has no kind of its own. */
export function needOf(row: Facts): TaskNeed | null {
  if (waitsForStart(row)) return { kind: 'start', why: WHY_START[row.asks_start], choices: [] }
  if ((row.status !== 'blocked' && row.status !== 'review') || row.asks_giver) return null
  const kind = row.need ?? (row.status === 'review' ? 'check' : 'problem')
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
