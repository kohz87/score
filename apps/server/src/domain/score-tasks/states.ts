import type { TaskColumn, TaskSummary } from '@score/contract'

// The states of a task Score keeps (RT.R5-4) and every way between them. Pure: `store.ts` applies it.

export const TASK_STATES = [
  'todo', // waits for others, or nobody has started it
  'ready', // may start as soon as its agent and chat are free
  'scheduled', // parked by a pause (`domain/holds.ts`)
  'running',
  'review',
  'blocked',
  'done',
  'archived',
] as const
export type TaskState = (typeof TASK_STATES)[number]

export const TASK_MOVES = [
  'start',
  'begin',
  'finish',
  'fail',
  'block',
  'unblock',
  'request_review',
  'request_changes',
  'reopen',
  'restart',
  'complete',
  'archive',
  'park',
  'unpark',
  'depend',
  'free',
] as const
export type TaskMove = (typeof TASK_MOVES)[number]

export interface TaskFacts {
  /** A task it depends on isn't done. */
  open: boolean
  /** Somebody started it. */
  wanted: boolean
}

/** Moves by which somebody asks for the work: the task is wanted from then on, even while it waits for others. */
export const STARTS: ReadonlySet<TaskMove> = new Set([
  'start',
  'unblock',
  'request_changes',
  'restart',
])

type Next = TaskState | null | ((facts: TaskFacts) => TaskState | null)

/** Ready only when it is wanted and nothing is open: a pause also parks tasks nobody has started. */
const waiting: Next = ({ open, wanted }) => (wanted && !open ? 'ready' : 'todo')
const started: Next = ({ open }) => (open ? 'todo' : 'ready')

const none: Record<TaskMove, null> = {
  start: null,
  begin: null,
  finish: null,
  fail: null,
  block: null,
  unblock: null,
  request_review: null,
  request_changes: null,
  reopen: null,
  restart: null,
  complete: null,
  archive: null,
  park: null,
  unpark: null,
  depend: null,
  free: null,
}
/** What a person may do with any task that isn't being worked on, done or archived. */
const byHand = { block: 'blocked', request_review: 'review', complete: 'done' } as const
const put = { ...none, ...byHand, archive: 'archived' } as const

// A state that stays the same is an answer; null is a refusal.
const TABLE: Record<TaskState, Record<TaskMove, Next>> = {
  todo: { ...put, start: started, park: 'scheduled', depend: waiting, free: waiting },
  ready: {
    ...put,
    // Starting it twice is no mistake: a create that was sent again starts its task again too.
    start: started,
    begin: ({ open }) => (open ? null : 'running'),
    park: 'scheduled',
    depend: waiting,
    free: waiting,
  },
  // Started while it is parked: it is wanted now, and Resume lets it go.
  scheduled: {
    ...put,
    start: 'scheduled',
    unpark: waiting,
    depend: 'scheduled',
    free: 'scheduled',
  },
  running: { ...none, finish: 'review', fail: 'blocked' },
  review: {
    ...put,
    request_review: null,
    request_changes: started,
    reopen: 'todo',
    depend: 'review',
    free: 'review',
  },
  blocked: {
    ...put,
    block: null,
    unblock: started,
    reopen: 'todo',
    depend: 'blocked',
    free: 'blocked',
  },
  // Two moves of their own, so that a create or a start that is sent again never runs done work twice.
  done: { ...none, archive: 'archived', reopen: 'todo', restart: started },
  archived: none,
}

/** Where the move leads; null: refused. */
export function nextState(from: TaskState, move: TaskMove, facts: TaskFacts): TaskState | null {
  const next = TABLE[from][move]
  return typeof next === 'function' ? next(facts) : next
}

const COLUMNS: Record<TaskState, TaskColumn> = {
  todo: 'planned',
  ready: 'planned',
  scheduled: 'planned',
  running: 'working',
  review: 'in_review',
  blocked: 'needs_you',
  done: 'done',
  archived: 'done', // never listed; the column a removed Hermes task gets too
}
export function columnOf(state: TaskState): TaskColumn {
  return COLUMNS[state]
}

/** `openKeys`: the tasks it still waits for, as people see them (`T-3`). */
export function badgeOf(state: TaskState, openKeys: readonly string[]): TaskSummary['badge'] {
  if (state === 'blocked') return { kind: 'blocked', label: 'Blocked' }
  if (state !== 'todo' || !openKeys.length) return null
  const more = openKeys.length > 2 ? ` and ${openKeys.length - 2} more` : ''
  return { kind: 'starts_after', label: `Starts after ${openKeys.slice(0, 2).join(', ')}${more}` }
}

/** Why a move was refused, in words. */
export function refusal(from: TaskState, move: TaskMove): string {
  if (from === 'archived') return 'This task is archived.'
  if (from === 'done') return 'This task is already done.'
  if (from === 'running')
    return move === 'start' || move === 'begin'
      ? 'This task is already being worked on.'
      : 'Stop the run first.'
  if (move === 'restart') return 'This task isn’t done.'
  if (move === 'reopen') return 'This task is in To do already.'
  if (move === 'unblock') return 'This task isn’t blocked.'
  if (move === 'park') return 'This task isn’t waiting to start.'
  if (from === 'blocked')
    return move === 'block'
      ? 'This task is already blocked.'
      : 'This task is blocked. Unblock it first.'
  if (from === 'review' && (move === 'start' || move === 'request_review'))
    return 'This task waits for you to look at it.'
  return 'That isn’t possible for this task right now.'
}

/** What the activity says of each move. */
export const SAYS: Record<TaskMove, string> = {
  start: 'Started',
  begin: 'Work began',
  finish: 'Finished',
  fail: 'The work ended without a result',
  block: 'Blocked',
  unblock: 'Unblocked',
  request_review: 'Put up for review',
  request_changes: 'Changes requested',
  reopen: 'Reopened',
  restart: 'Reopened and started',
  complete: 'Marked done',
  archive: 'Archived',
  park: 'Paused',
  unpark: 'Resumed',
  depend: 'Waits for another task',
  free: 'Nothing it waits for is open',
}
/** What the task's activity says of a move nobody added words to. */
export const saidOf = (from: TaskState, move: TaskMove): string =>
  move === 'reopen' && from === 'blocked' ? 'Put back in To do' : SAYS[move]
