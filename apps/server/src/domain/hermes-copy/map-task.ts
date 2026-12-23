import { cut, notCopied } from './map-job.ts'
import type { HermesTask } from './types.ts'

// A task of Hermes as one of Score's (RT.R7-5). Pure. No copy is ready, running or wanted, so nothing starts by itself. What
// doesn't fit is named in `why`, which the preview shows.

type Ref = Pick<HermesTask, 'board' | 'id'>
/** `origin_key` of the copy: one task of Hermes has one row, whoever copies it. */
export const taskKey = ({ board, id }: Ref): string =>
  `hermes:${board.replace(/[%:]/g, encodeURIComponent)}:${id}`

/** The way back from `taskKey`. */
export function originalOfKey(key: string): Ref | null {
  const [, board, id] = /^hermes:([^:]*):(.*)$/s.exec(key) ?? []
  return board === undefined || id === undefined
    ? null
    : { board: board.replace(/%(?:25|3A)/g, decodeURIComponent), id }
}

export interface TaskHave {
  now: string
  agentId: string
  /** Keys of the tasks it goes on waiting for in Score. */
  linked: ReadonlySet<string>
}
export interface NewCopiedTask {
  title: string
  body: string
  /** Null: nobody's yet. */
  assignee: string | null
  state: 'todo' | 'blocked' | 'review' | 'done'
  note: string | null
  createdAt: string
  /** Set exactly for `done`. */
  completedAt: string | null
  /** Oldest first. `n`: its place among all comments; a long one is several lines with the same place. */
  comments: { n: number; author: string; at: string; text: string }[]
  dependsOn: string[]
}
export type MappedTask =
  | { result: 'copied' | 'changed'; task: NewCopiedTask; why: string | null; blocker: false }
  | { result: 'left'; task?: undefined; why: string; blocker: boolean }

const STATES: Record<string, NewCopiedTask['state']> = {
  todo: 'todo',
  blocked: 'blocked',
  review: 'review',
  done: 'done',
  // In Score these start by themselves, or are held by a pause that nobody made.
  ready: 'todo',
  scheduled: 'todo',
  triage: 'todo',
}
const stateOf = (status: string) => (Object.hasOwn(STATES, status) ? STATES[status]! : null)

const comesAlong = (task: HermesTask, agentId: string): boolean =>
  stateOf(task.status) !== null && (task.assignee === null || task.assignee === agentId)

const MAX_LINKS = 20
/**
 * The tasks with those they wait for first, and which of these links can be made: to a task that comes along earlier in this
 * order (so never in a circle), or to one that was copied before.
 */
export function planLinks(
  tasks: readonly HermesTask[],
  agentId: string,
  copied: ReadonlySet<string>,
): { task: HermesTask; linked: string[] }[] {
  const byKey = new Map(tasks.map((task) => [taskKey(task), task]))
  const placed = new Set<string>()
  const order: { task: HermesTask; linked: string[] }[] = []
  const entered = new Set<string>()
  // A stack of its own: a chain of thousands of tasks must not end the server.
  const stack = [...byKey.keys()].reverse()
  while (stack.length) {
    const key = stack.at(-1)!
    const task = byKey.get(key)!
    const parents = [...new Set(task.waitsFor.map(taskKey))]
    if (!entered.has(key)) {
      entered.add(key)
      stack.push(...parents.filter((parent) => byKey.has(parent) && !entered.has(parent)).reverse())
      continue
    }
    stack.pop()
    if (placed.has(key)) continue
    const linked = parents.filter((parent) =>
      byKey.has(parent)
        ? placed.has(parent) && comesAlong(byKey.get(parent)!, agentId)
        : copied.has(parent),
    )
    order.push({ task, linked: linked.slice(0, MAX_LINKS) })
    placed.add(key)
  }
  return order
}

const MAX_TITLE = 500
const MAX_BODY = 32_000
const MAX_NOTE = 4_000
const MAX_COMMENTS = 200
/** A line of a task's activity in Score holds this much. */
const MAX_LINE = 2_000

const clean = (text: string | null) => (text ?? '').replaceAll('\0', '')

/** One form of time, never later than now; `other` when Hermes didn't say. */
function timeOf(value: string | null, now: string, other: string): string {
  const at = value === null ? NaN : Date.parse(value)
  return Number.isNaN(at) ? other : new Date(Math.min(at, Date.parse(now))).toISOString()
}

function inLines(text: string): string[] {
  const lines: string[] = []
  for (let rest = text; rest;) {
    const line = cut(rest, MAX_LINE)
    // A line of spaces alone is refused as a comment, and says nothing.
    if (line.trim()) lines.push(line)
    rest = rest.slice(line.length)
  }
  return lines
}

export function mapTask(task: HermesTask, have: TaskHave): MappedTask {
  const left = (why: string, blocker = false): MappedTask => ({ result: 'left', why, blocker })
  if (task.assignee !== null && task.assignee !== have.agentId)
    return left('It is given to another agent.')
  if (task.status === 'running') return left('This task is running in Hermes.', true)
  if (task.status === 'archived') return left('It is archived.')
  const state = stateOf(task.status)
  if (!state) return left(`Hermes says “${task.status}”, which Score doesn’t know.`)

  const why: string[] = []
  if (state !== task.status) why.push('It waits until you start it.')
  const { now } = have
  const createdAt = timeOf(task.createdAt, now, now)
  if (task.createdAt === null) why.push('Hermes doesn’t say when it was made.')
  if (state === 'done' && task.completedAt === null)
    why.push('Hermes doesn’t say when it was done.')

  const fullTitle = clean(task.title).trim()
  const title = cut(fullTitle, MAX_TITLE).trim() || 'Task without a title'
  if (!fullTitle) why.push('It had no title.')
  const long = fullTitle.length > MAX_TITLE
  if (long) why.push('Its whole title is in the text.')

  const lost = task.waitsFor.filter((parent) => !have.linked.has(taskKey(parent)))
  const waited = lost.map((parent) => `Waited for “${cut(clean(parent.title), 200)}” in Hermes.`)
  if (lost.length) why.push('Not all it waited for comes along: its note names the rest.')
  const said = [...waited, clean(task.note).trim()].filter(Boolean).join('\n')
  // Score has a note only on what waits for a person or is done; on the others it goes under the text.
  const under = state === 'todo' && said ? `\n\n${said}` : ''
  const over = long ? `${fullTitle}\n\n` : ''
  const text = clean(task.body)
  const room = Math.max(0, MAX_BODY - over.length - under.length)
  if (text.length > room) why.push(`Only the first ${room} characters of its text come along.`)
  const body = cut(over + cut(text, room) + under, MAX_BODY)
  if (over.length + under.length > MAX_BODY) why.push('Its note was shortened.')
  if (!under && said.length > MAX_NOTE) why.push('Its note was shortened.')

  const all = task.comments
    .map(({ author, at, text: words }) => ({
      // Hermes knows the person at Score as `score`; in Score that is Score itself.
      author: author === 'score' ? 'you' : author || 'score',
      at: timeOf(at, now, createdAt),
      text: clean(words),
    }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  if (all.length > MAX_COMMENTS) why.push(`Only its newest ${MAX_COMMENTS} comments come along.`)
  const first = Math.max(0, all.length - MAX_COMMENTS)
  const comments = all
    .slice(first)
    .flatMap((comment, index) =>
      inLines(comment.text).map((line) => ({ ...comment, n: first + index, text: line })),
    )
  why.push(...notCopied(task.left))
  return {
    result: why.length ? 'changed' : 'copied',
    why: why.length ? why.join(' ') : null,
    blocker: false,
    task: {
      ...{ title, body, assignee: task.assignee, state, createdAt, comments },
      note: under || !said ? null : cut(said, MAX_NOTE),
      completedAt: state === 'done' ? timeOf(task.completedAt, now, now) : null,
      dependsOn: [...have.linked],
    },
  }
}
