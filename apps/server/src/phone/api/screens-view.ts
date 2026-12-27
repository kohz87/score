import {
  type AppScreenDetail,
  type AppScreenRow,
  type AppScreenState,
  type BotScreenStatus,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { TURNS_OF } from '../../domain/score-tasks/belongs.ts'
import { readTaskRow } from '../../domain/score-tasks/rows.ts'
import { nextAfter, runOnTop, stopOfRun, workOfRun } from '../../domain/work-of-run.ts'
import { stepsOf } from './screen-steps.ts'
import { isChatShown } from './shown-chats.ts'
import { withoutPlaces } from './without-places.ts'

// What a phone learns of an agent's screen (decision 237). Every field is built anew: a step has output, differences of files and
// addresses in it, and none of that leaves. Pure.

const SAID = {
  person: 'Somebody works on this screen.',
  shared: 'Somebody works in the shared browser.',
  web: 'Works in the shared browser. Watch it on the web.',
  sandboxed: 'This screen runs inside the agent’s sandbox, where Score can’t show it.',
  unavailable: 'Score can’t show this screen.',
} as const
/** So long the list says that the person stopped it. */
const JUST_MS = 10 * 60_000

// The index is named where SQLite would rather go through all steps in their order.
/** Where the newest step of this run in a browser was: on its own screen, in the shared one, or on none. */
function browserOf(sqlite: DatabaseSync, agentId: string, runId: string): 'own' | 'shared' | null {
  const row = sqlite
    .prepare(
      'SELECT screen FROM watch_frames INDEXED BY watch_frames_run_screen WHERE run_id = ? AND agent_id = ? AND screen IS NOT NULL ORDER BY seq DESC LIMIT 1',
    )
    .get(runId, agentId)
  return row === undefined ? null : row['screen'] === 'shared' ? 'shared' : 'own'
}
const newestStep = (sqlite: DatabaseSync, agentId: string, where = '1', index = '') => {
  const row = sqlite
    .prepare(
      `SELECT at, seq, run_id AS run FROM watch_frames ${index && `INDEXED BY ${index}`} WHERE agent_id = ? AND ${where} ORDER BY seq DESC LIMIT 1`,
    )
    .get(agentId)
  return row && { at: String(row['at']), seq: Number(row['seq']), run: row['run'] as string | null }
}
/** Its newest work was ended by a person, a moment ago. */
function isStopped(sqlite: DatabaseSync, agentId: string, now: number): boolean {
  const row = sqlite
    .prepare(
      `SELECT r.ended_at AS ended, EXISTS (SELECT 1 FROM message_runs m WHERE m.run_id = r.id AND m.stop_requested_at IS NOT NULL) AS stopped
       FROM runs r WHERE r.profile = ? ORDER BY r.started_at DESC, r.id DESC LIMIT 1`,
    )
    .get(agentId)
  return row?.['stopped'] === 1 && now - Date.parse(String(row['ended'])) < JUST_MS
}

/** What Score knows of a screen, and who has control in the moment in which it answers. */
export interface Look {
  /** Of its screen a moment ago; null: Score didn't get an answer. */
  status: Pick<
    BotScreenStatus,
    'state' | 'reason' | 'starting' | 'frameSeq' | 'width' | 'height'
  > | null
  /** A person has control of it now. Null: nobody knows, so nothing of its work is told. */
  held: boolean | null
  /** The same of the shared browser, where somebody works in the person's own sign-ins. */
  sharedHeld: boolean
}
export interface Seen {
  row: AppScreenRow
  /** Nobody has control, so what it does may be told. */
  isTold: boolean
  /** What it works on now. */
  run: string | null
}
export function screenRow(
  sqlite: DatabaseSync,
  agentId: string,
  { status, held, sharedHeld }: Look,
  now: number,
): Seen {
  const run = runOnTop(sqlite, agentId)
  const own = newestStep(sqlite, agentId, "screen = 'own'", 'watch_frames_screen')
  const row = (state: AppScreenState, why: string | null = null): Seen => {
    const isTold = state !== 'person' && held !== null
    const step = isTold && run !== null ? stepsOf(sqlite, agentId, run).at(-1) : undefined
    return {
      ...{ run, isTold },
      row: {
        ...{ agentId, state, why },
        what: isTold && run !== null ? titleShown(sqlite, run) : null,
        ...{ step: step?.words ?? null, lastUsed: own?.at ?? null },
        stopped: run === null && isTold && isStopped(sqlite, agentId, now),
      },
    }
  }
  if (held || status?.state === 'human') return row('person', SAID.person)
  if (held === null) return row('off', SAID.unavailable)
  if (run !== null && browserOf(sqlite, agentId, run) === 'shared')
    return sharedHeld ? row('person', SAID.shared) : row('web', SAID.web)
  if (status === null) return row('off', SAID.unavailable)
  const reason = status.reason ? withoutPlaces(status.reason) : null
  switch (status.state) {
    case 'running':
      return row(run === null ? 'off' : 'live')
    case 'sandboxed':
      return row('off', SAID.sandboxed)
    case 'unavailable':
      return row('off', reason ? `${SAID.unavailable} ${reason}` : SAID.unavailable)
    case 'off':
      return status.starting ? row('starting', reason) : row('off')
  }
}
/** Of a chat that this phone doesn't see nothing is told. */
function titleShown(sqlite: DatabaseSync, runId: string): string | null {
  const { title, taskId, reply } = workOfRun(sqlite, runId)
  return taskId !== null || (reply && isChatShown(sqlite, reply.roomId)) ? title : null
}
/** How a phone may end this work; null: on the web only. */
export function stopShown(sqlite: DatabaseSync, agentId: string, runId: string) {
  const how = stopOfRun(sqlite, agentId, runId)
  return how && ('taskId' in how || isChatShown(sqlite, how.roomId)) ? how : null
}

export function screenDetail(
  sqlite: DatabaseSync,
  agentId: string,
  look: Look,
  now: number,
): AppScreenDetail {
  const { row, run, isTold } = screenRow(sqlite, agentId, look, now)
  const { status } = look
  const nothing = { run: null, title: null, chat: null, taskId: null, stop: null }
  const shows = row.state === 'live' && status?.state === 'running'
  const size = {
    seq: (shows && status.frameSeq) || null,
    width: (shows && status.width) || null,
    height: (shows && status.height) || null,
  }
  if (!isTold) return { ...row, ...nothing, ...size, steps: [] }
  const last = run ?? newestStep(sqlite, agentId, 'run_id IS NOT NULL')?.run ?? null
  const steps = last === null ? [] : stepsOf(sqlite, agentId, last)
  if (run === null) return { ...row, ...nothing, ...size, steps }
  const { taskId, reply } = workOfRun(sqlite, run)
  const chat = reply && isChatShown(sqlite, reply.roomId) ? reply : null
  return {
    ...{ ...row, run, title: row.what, ...size, steps, taskId },
    chat: chat && { chatId: chat.roomId, messageId: chat.messageId },
    stop: stopShown(sqlite, agentId, run) && {
      next: nextAfter(sqlite, agentId, run, (roomId) => isChatShown(sqlite, roomId)),
    },
  }
}

/** The place of its newest step: the screen that is on top. */
export const newestOf = (sqlite: DatabaseSync, agentId: string): string =>
  newestStep(sqlite, agentId)?.at ?? ''

/**
 * Whether this agent works on its own screen at this moment, by its steps alone: nobody has to be asked, so a chat and the stream can
 * say it. A run that hasn't used its browser yet has nothing to watch.
 */
export function worksOnScreen(sqlite: DatabaseSync, agentId: string): boolean {
  const run = runOnTop(sqlite, agentId)
  return run !== null && browserOf(sqlite, agentId, run) === 'own'
}
/** For a message that is being written: the agent whose screen shows it. */
export function screenOfMessage(sqlite: DatabaseSync, messageId: string): string | undefined {
  const row = sqlite.prepare("SELECT run_id AS run, agent_id AS agent FROM message_runs WHERE message_id = ? AND state = 'active' AND run_id IS NOT NULL").get(messageId) // prettier-ignore
  if (row === undefined) return undefined
  const agentId = String(row['agent'])
  return runOnTop(sqlite, agentId) === row['run'] && worksOnScreen(sqlite, agentId) ? agentId : undefined // prettier-ignore
}
/** The same of a task, for the agent that has it. */
export function screenOfTask(sqlite: DatabaseSync, taskId: string): string | undefined {
  const task = readTaskRow(sqlite, taskId)
  if (task?.status !== 'running' || !task.assignee || !task.job_id || !task.message_id)
    return undefined
  const row = sqlite
    .prepare(
      `SELECT m.message_id AS id FROM message_runs m WHERE ${TURNS_OF} AND m.agent_id = ? AND m.state = 'active' LIMIT 1`,
    ) // prettier-ignore
    .get(task.job_id, task.message_id, task.assignee)
  return row && screenOfMessage(sqlite, String(row['id']))
}
