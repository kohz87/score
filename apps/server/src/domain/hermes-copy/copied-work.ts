import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { listProviderRows } from '../model-providers.ts'
import { readRow, turnOff, type RepeatingRow } from '../repeating/rows.ts'
import { createRepeating, patchRepeating } from '../repeating/store.ts'
import { hostZone } from '../repeating/words.ts'
import { childrenOf, needTask, parentsOf, readTaskRow } from '../score-tasks/rows.ts'
import {
  commentTask,
  createTask,
  moveTask,
  patchTask,
  unwantTask,
  type NewTask,
} from '../score-tasks/store.ts'
import {
  copiedTaskKeys,
  isLiveJob,
  isLiveTask,
  listedJobId,
  noteId,
  readNote,
  writeNote,
} from './copy-notes.ts'
import { mapJob, type JobHave, type NewRepeating } from './map-job.ts'
import { mapTask, planLinks, taskKey, type NewCopiedTask } from './map-task.ts'
import {
  TakenSchema,
  type CopiedWork,
  type CopyMove,
  type HermesJob,
  type HermesTask,
  type Taken,
} from './types.ts'

// Hermes' jobs and tasks of one agent, written into Score through the stores of R5 (RT.R7-5). Everything it makes is off:
// a job waits for its switch, a task for somebody to start it.

const WAITS = 'Copied from Hermes. Turn it on when the old one is off there.'
const WENT_BACK = 'The agent went back to Hermes.'

/** What `mapJob` has to know, the same for the preview and the move. */
export const jobHave = (
  sqlite: DatabaseSync,
  now: string,
  shownZone: string = hostZone(),
): JobHave => ({
  ...{ now, shownZone, hostZone: hostZone() },
  providers: listProviderRows(sqlite).map(({ id, kind, origin, local, keySealed }) => ({
    ...{ id, kind, origin, hasKey: local || keySealed !== null },
  })),
})

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
/** What a person can change in a job, its switch aside. */
const contentOf = (row: RepeatingRow) =>
  digest([
    ...[row.title, row.prompt, row.schedule, row.timezone],
    ...[row.model, row.room_id, row.spend_cap_usd],
  ])

/** Makes the copy of the job, or brings `old` up to date. It is off, and the note says whose copy it is. */
export function putJobCopy(
  tx: DatabaseSync,
  copy: {
    owner: string
    agentId: string
    hermesId: string
    next: NewRepeating
    old?: RepeatingRow | null
    at: string
  },
): string {
  const { owner, agentId, hermesId, next, old, at } = copy
  // The store makes and changes jobs that are on; off again in the same transaction, it was never on for the runner.
  const { id } = old
    ? patchRepeating(tx, old.id, { ...next, enabled: true }, at)
    : createRepeating(tx, agentId, next, at)
  turnOff(tx, id, WAITS, at)
  const given = contentOf(readRow(tx, id)!)
  // The note is the owner's: it hides the original only when that agent itself has moved.
  const note = { part: 'job' as const, agentId: owner, hermesId, given, comments: 0, scoreId: id }
  writeNote(tx, noteId('job', hermesId), note, at)
  return id
}

/** The copy of the job in Score, made or brought up to date; null when the job can't be copied and never was. */
function copyJob(tx: DatabaseSync, move: CopyMove, job: HermesJob, have: JobHave): string | null {
  const hermesId = listedJobId(move.agentId, job.id)
  const note = readNote(tx, noteId('job', hermesId))
  const old = note && isLiveJob(tx, note.scoreId) ? readRow(tx, note.scoreId) : null
  const { job: next } = mapJob(job, have)
  if (!next) return old?.id ?? null
  // Changed, moved or turned on by a person: it is theirs, and stays as it is.
  if (old && (old.enabled || old.agent_id !== move.agentId || contentOf(old) !== note?.given))
    return old.id
  const { agentId, at } = move
  return putJobCopy(tx, { owner: agentId, agentId, hermesId, next, old, at })
}

/** Whether `id` already waits for `target`, over any number of tasks. */
function waitsOn(tx: DatabaseSync, id: string, target: string): boolean {
  const seen = new Set([id])
  for (const next of seen) {
    if (next === target) return true
    for (const parent of parentsOf(tx, next)) seen.add(parent.id)
  }
  return false
}

/** The revisions at which moves left their tasks; a task that still has one of its own wasn't touched since. */
function leftAt(tx: DatabaseSync): Map<string, Set<number>> {
  const all = new Map<string, Set<number>>()
  for (const row of tx.prepare('SELECT taken FROM hermes_copies').all())
    for (const { id, revision } of TakenSchema.parse(JSON.parse(String(row['taken']))).tasks)
      all.set(id, (all.get(id) ?? new Set()).add(revision))
  return all
}

/** The store's type doesn't name the origin yet that its table takes (0124). */
const ORIGIN = 'hermes' as string as NewTask['origin']

function addComments(tx: DatabaseSync, id: string, next: NewCopiedTask, from: number): void {
  for (const { n, author, at, text } of next.comments)
    if (n >= from) commentTask(tx, id, text, author, at)
}

/** From `todo` or another state that a person may take a task out of. */
function arrive(tx: DatabaseSync, id: string, next: NewCopiedTask, now: string): void {
  const text = next.note ?? undefined
  if (next.state === 'blocked') moveTask(tx, id, 'block', now, { text })
  if (next.state === 'review') moveTask(tx, id, 'request_review', now, { text })
  if (next.state === 'done') moveTask(tx, id, 'complete', next.completedAt ?? now, { text })
}

/** Brings a copy that nobody touched to where the original is now. */
function refresh(
  tx: DatabaseSync,
  id: string,
  next: NewCopiedTask,
  parents: string[],
  now: string,
): void {
  const { status, note } = needTask(tx, id)
  const { title, body, state } = next
  patchTask(
    tx,
    id,
    {
      ...{ title, body, assignee: next.assignee ?? undefined },
      // What is done waits for nothing.
      dependsOn: status === 'done' ? undefined : parents,
    },
    now,
  )
  if (state === status && (state === 'todo' || state === 'done' || next.note === note)) return
  const back = state === 'todo' || state === status
  if (status === 'done' || (back && needTask(tx, id).assignee === null)) {
    // Score has no way there: said, so that nobody takes the state for Hermes'.
    commentTask(
      tx,
      id,
      [`In Hermes it is “${state}” now.`, next.note].filter(Boolean).join('\n'),
      'score',
      now,
    )
    return
  }
  if (back && status !== 'todo') {
    // The store's only way back also starts it. Taken back at once, before any runner can see it.
    moveTask(tx, id, status === 'blocked' ? 'unblock' : 'request_changes', now)
    unwantTask(tx, id, now)
  }
  arrive(tx, id, next, now)
}

/** The task's copy if this move made it or brought it up to date; null when it stays as it is. */
function copyTask(
  tx: DatabaseSync,
  move: CopyMove,
  { task, linked }: { task: HermesTask; linked: string[] },
  untouched: (id: string) => boolean,
): string | null {
  const key = taskKey(task)
  const id = noteId('task', key)
  const note = readNote(tx, id)
  const old = note && readTaskRow(tx, note.scoreId)
  const parents = new Map<string, string>()
  for (const parentKey of linked) {
    const parent = readNote(tx, noteId('task', parentKey))?.scoreId
    if (parent && isLiveTask(tx, parent) && !(old && waitsOn(tx, parent, old.id)))
      parents.set(parentKey, parent)
  }
  const { task: next } = mapTask(task, {
    ...{ now: move.at, agentId: move.agentId },
    linked: new Set(parents.keys()),
  })
  if (!next) return null
  const { title, body, state, assignee, comments, dependsOn } = next
  const seen = task.comments.length
  const given = digest([title, body, state, next.note, assignee, dependsOn, seen])
  const held = task.status === 'scheduled'
  const noted = { part: 'task' as const, agentId: move.agentId, hermesId: task.id, given, held }
  if (old) {
    // Somebody who started a task that waits for this one has built on it: finishing it here would start that work.
    const builtOn = childrenOf(tx, old.id).some(
      (child) => child.wanted && child.completed_at === null,
    )
    if (!untouched(old.id) || builtOn) {
      writeNote(tx, id, { ...note!, agentId: move.agentId, held }, move.at)
      return null
    }
    if (note!.given !== given) {
      addComments(tx, old.id, next, note!.comments)
      refresh(tx, old.id, next, [...parents.values()], move.at)
    }
    writeNote(tx, id, { ...noted, comments: seen, scoreId: old.id }, move.at)
    return old.id
  }
  const made = createTask(
    tx,
    {
      ...{ title, body, assignee: assignee ?? undefined, dependsOn: [...parents.values()] },
      ...{ createdBy: 'score', origin: ORIGIN, wanted: false, key },
    },
    next.createdAt,
  ).task.id
  if (comments.length) addComments(tx, made, next, 0)
  arrive(tx, made, next, move.at)
  writeNote(tx, id, { ...noted, comments: seen, scoreId: made }, move.at)
  return made
}

function copyTasks(tx: DatabaseSync, move: CopyMove): Taken['tasks'] {
  const left = leftAt(tx)
  const revisionOf = (id: string) => readTaskRow(tx, id)?.revision
  const untouched = new Set(
    [...left].filter(([id, at]) => at.has(revisionOf(id) ?? 0)).map(([id]) => id),
  )
  const before = new Map([...untouched].map((id) => [id, revisionOf(id)]))
  const mine = new Set<string>()
  for (const planned of planLinks(move.tasks, move.agentId, copiedTaskKeys(tx))) {
    const id = copyTask(tx, move, planned, (one) => untouched.has(one))
    if (id !== null) mine.add(id)
  }
  // A link or an end also counts up the task at its other side. That was this move, not a person.
  for (const [id, revision] of before) if (revisionOf(id) !== revision) mine.add(id)
  return [...mine].map((id) => ({ id, revision: needTask(tx, id).revision }))
}

/** The copied jobs that the agent's return turns off. One that a person gave to another agent is that agent's by now. */
export const jobsToTurnOff = (
  tx: DatabaseSync,
  agentId: string,
  { jobs }: Pick<Taken, 'jobs'>,
): RepeatingRow[] =>
  jobs.flatMap((id) => {
    const row = readRow(tx, id)
    return row?.enabled && row.removed_at === null && row.agent_id === agentId ? [row] : []
  })

export const copiedWork: CopiedWork = {
  copy(tx, move) {
    if (!tx.isTransaction) throw new Error('Copying work requires the transaction of the move')
    // Codex has neither jobs nor tasks: the preview says so.
    if (move.to !== 'score') return { jobs: [], tasks: [] }
    const have = jobHave(tx, move.at)
    const jobs = move.jobs.flatMap((job) => copyJob(tx, move, job, have) ?? [])
    return { jobs: [...new Set(jobs)], tasks: copyTasks(tx, move) }
  },
  undo(tx, agentId, taken, now) {
    if (!tx.isTransaction)
      throw new Error('Taking a copy back requires the transaction of the return')
    return jobsToTurnOff(tx, agentId, taken).map(({ id, title }) => {
      turnOff(tx, id, WENT_BACK, now)
      return title
    })
  },
}
