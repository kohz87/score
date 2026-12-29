import {
  ExchangeActionSchema,
  GoalDoingSchema,
  GoalNamedFileSchema,
  type GoalDoing,
} from '@score/contract'
import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { updateGoal, type GoalRow } from '../store.ts'
import type { MadePlace, SavedPlace } from './place.ts'
import { isGoalRoomId } from './room-id.ts'
import { LOOK_AGAIN } from './words.ts'

// The rows of what works on a goal (decision 241). A goal has at most one open step, and a step is one turn: so one agent after
// another works, and after a restart the open step says where everything stood.

const FileSchema = z.object({
  path: z.string(),
  added: z.int().nullable(),
  removed: z.int().nullable(),
})
const json = <T extends z.ZodType>(schema: T) =>
  z.string().transform((text) => schema.parse(JSON.parse(text)))
const NamedSchema = json(z.array(GoalNamedFileSchema))

const WorkSchema = z.object({
  ...{ goal_id: z.string(), job_id: z.string(), message_id: z.string(), made: z.int() },
  ...{ root: z.string().nullable(), branch: z.string().nullable(), base: z.string().nullable() },
  ...{ note: z.string().nullable(), files_left: z.int(), closed: z.int(), brake_after: z.int() },
  ...{ merged_into: z.string().nullable(), wait_until: z.string().nullable() },
  ...{ wait_is_short: z.int(), wait_memory: z.string().nullable(), holds_brought: z.int() },
  files: json(z.array(FileSchema)),
  ...{ packages: z.string().nullable(), prepared: z.string(), prepare_note: z.string().nullable() },
  doing: json(GoalDoingSchema).nullable(),
  ...{ word: z.string(), trouble_told: z.int(), left_behind: json(z.array(z.string())) },
  ...{ not_saved: NamedSchema, held: NamedSchema },
  brought: json(
    z.array(z.object({ name: z.string(), place: z.string(), ids: z.array(z.string()) })),
  ),
  /** What a round that had used up its turns left open, for the round it goes to (decision 257). */
  open: json(z.object({ round: z.int(), text: z.array(z.string()), names: z.array(z.string()) })).nullable(), // prettier-ignore
})
export type WorkRow = z.infer<typeof WorkSchema>

const StepSchema = z.object({
  ...{ n: z.int(), goal_id: z.string(), part_id: z.string().nullable(), agent_id: z.string() },
  ...{ input: z.string(), state: z.enum(['next', 'going', 'ended', 'read']) },
  ...{ turn_id: z.string().nullable(), tree: z.string().nullable(), status: z.string().nullable() },
  head: z.string().nullable(),
  reply: z.string().nullable(),
  actions: json(z.array(ExchangeActionSchema)).nullable(),
  halted: z.int(),
  given: json(z.array(z.string())),
})
export type StepRow = z.infer<typeof StepSchema>

const TellSchema = z.object({ id: z.string(), room_id: z.string(), job_id: z.string() })
const RoomSchema = z.object({ chat_job_id: z.string(), room_id: z.string(), job_id: z.string() })
export type GoalRoom = z.infer<typeof RoomSchema>

const one = <T>(schema: z.ZodType<T>, row: unknown): T | null =>
  row === undefined ? null : schema.parse(row)

export const workOfGoal = (sqlite: DatabaseSync, goalId: string): WorkRow | null =>
  one(
    WorkSchema,
    sqlite
      .prepare(
        'SELECT w.*, g.work_copy AS root, g.branch FROM goal_work w JOIN goals g ON g.id = w.goal_id WHERE w.goal_id = ?',
      )
      .get(goalId),
  )
export const roomOfChat = (sqlite: DatabaseSync, chatJobId: string): GoalRoom | null =>
  one(RoomSchema, sqlite.prepare('SELECT * FROM goal_rooms WHERE chat_job_id = ?').get(chatJobId))
export const goalRoom = (sqlite: DatabaseSync, roomId: string): GoalRoom | null =>
  one(RoomSchema, sqlite.prepare('SELECT * FROM goal_rooms WHERE room_id = ?').get(roomId))

/** The rooms where the goals of this room's chats are worked on. */
export const goalRoomsOf = (sqlite: DatabaseSync, roomId: string): string[] =>
  sqlite
    .prepare(
      'SELECT r.room_id AS id FROM goal_rooms r JOIN jobs j ON j.id = r.chat_job_id WHERE j.room_id = ?',
    )
    .all(roomId)
    .map(({ id }) => String(id))
/** Not only while a turn runs there: between two of them the next one still comes. */
export const isGoalRoomAtWork = (sqlite: DatabaseSync, roomId: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM goal_rooms r JOIN goals g ON g.job_id = r.chat_job_id
       WHERE r.room_id = ? AND g.state IN ('waiting', 'running', 'paused')`,
    )
    .get(roomId) !== undefined

/** By the message that all turns of the goal answer. */
export const goalFolder = (sqlite: DatabaseSync, messageId: string): string | null => {
  const row = sqlite
    .prepare(
      'SELECT g.work_copy FROM goal_work w JOIN goals g ON g.id = w.goal_id WHERE w.message_id = ?',
    )
    .get(messageId)
  return row?.['work_copy'] == null ? null : String(row['work_copy'])
}
/** The chat whose goals are worked on in this room; null for every other room. */
export function goalChatOf(
  sqlite: DatabaseSync,
  roomId: string,
): { roomId: string; jobId: string } | null {
  if (!isGoalRoomId(roomId)) return null
  const row = sqlite
    .prepare(
      'SELECT j.id, j.room_id FROM goal_rooms r JOIN jobs j ON j.id = r.chat_job_id WHERE r.room_id = ?',
    )
    .get(roomId)
  return row === undefined ? null : { roomId: String(row['room_id']), jobId: String(row['id']) }
}
export const placeOfWork = ({ root, branch, base, note, brought }: WorkRow): MadePlace => ({
  ...{ root, branch, base, note, brought },
})
/** What the other goals of its chat brought, the newest first. */
export const broughtBefore = (sqlite: DatabaseSync, goal: Pick<GoalRow, 'id' | 'job_id'>) =>
  sqlite
    .prepare(
      `SELECT g.id FROM goal_work w JOIN goals g ON g.id = w.goal_id
       WHERE g.job_id = ? AND g.id != ? AND w.made = 1 ORDER BY w.rowid DESC LIMIT 50`,
    )
    .all(goal.job_id, goal.id)
    .flatMap(({ id }) => {
      const work = workOfGoal(sqlite, String(id))
      return work?.root ? [{ root: work.root, brought: work.brought }] : []
    })
/** The last goal in the copy that this goal couldn't go on in, whose card leads to it from now on; null: there is none. */
export function goalOfReplaced(sqlite: DatabaseSync, goal: Pick<GoalRow, 'id' | 'job_id'>) {
  const row = sqlite
    .prepare(
      `SELECT g.id, g.room_id, g.job_id FROM goal_work w JOIN goals g ON g.id = w.goal_id
       JOIN work_copies c ON c.root = g.work_copy
       WHERE g.job_id = ? AND g.id != ? AND c.set_aside_at IS NOT NULL ORDER BY w.rowid DESC LIMIT 1`,
    )
    .get(goal.job_id, goal.id)
  return row === undefined ? null : one(TellSchema, row)
}
/** Its copy and branch are the goal's own (`setGoalCopy`). */
export function placeMade(sqlite: DatabaseSync, goalId: string, made: MadePlace): void {
  sqlite
    .prepare('UPDATE goal_work SET made = 1, base = ?, note = ?, brought = ? WHERE goal_id = ?')
    .run(made.base, made.note, JSON.stringify(made.brought ?? []), goalId)
}
/** What Score itself does for it now. */
export const noteDoing = (sqlite: DatabaseSync, goalId: string, doing: GoalDoing | null) =>
  sqlite
    .prepare('UPDATE goal_work SET doing = ? WHERE goal_id = ?')
    .run(doing && JSON.stringify(doing), goalId)
/** Once for each goal. `said`: what became of them. */
export const notePackages = (sqlite: DatabaseSync, goalId: string, said: string) =>
  sqlite.prepare('UPDATE goal_work SET packages = ? WHERE goal_id = ?').run(said, goalId)
/** `state`: what the commands ran for; '' when `failed` says what went wrong, so that they run again, but not after one that took too long. */
export const notePrepared = (
  sqlite: DatabaseSync,
  goalId: string,
  { state, failed }: { state: string; failed: string | null },
) =>
  sqlite
    .prepare('UPDATE goal_work SET prepared = ?, prepare_note = ? WHERE goal_id = ?')
    .run(state, failed, goalId)
/** What the person and the agents should know of how ready the copy is. */
export const readyNotes = (work: Pick<WorkRow, 'packages' | 'prepare_note'>): string[] =>
  [work.packages, work.prepare_note].flatMap((note) => note || [])
/** The person merged it into this branch of their folder; null: there is something new to merge. */
export function noteMerged(sqlite: DatabaseSync, goalId: string, into: string | null): void {
  sqlite.prepare('UPDATE goal_work SET merged_into = ? WHERE goal_id = ?').run(into, goalId)
}
/** The app of this goal couldn't start for want of memory or disk space: from the end of this turn on, its next step waits. Null: it runs. */
export function noteMemory(sqlite: DatabaseSync, goalId: string, note: string | null): void {
  sqlite.prepare('UPDATE goal_work SET wait_memory = ? WHERE goal_id = ?').run(note, goalId)
}
/** When the plan's limit resets that ended its last turn; null: it waits for nothing. `isShort`: for Score's own pace or for memory instead. */
export function noteLimit(
  sqlite: DatabaseSync,
  goalId: string,
  until: string | null,
  isShort = false,
): void {
  sqlite
    .prepare('UPDATE goal_work SET wait_until = ?, wait_is_short = ? WHERE goal_id = ?')
    .run(until, isShort ? 1 : 0, goalId)
  if (until === null) noteMemory(sqlite, goalId, null)
}
/** Whether a commit on its branch has a file that was only brought along. */
export function noteHolds(sqlite: DatabaseSync, goalId: string, holds: boolean): void {
  sqlite
    .prepare('UPDATE goal_work SET holds_brought = ? WHERE goal_id = ?')
    .run(holds ? 1 : 0, goalId)
}
export function noteFiles(
  sqlite: DatabaseSync,
  goalId: string,
  {
    files,
    filesLeft,
    leftBehind = [],
    notSaved = [],
    held = [],
    isGrave = false,
  }: Omit<SavedPlace, 'tree' | 'commit'>,
): void {
  noteHolds(sqlite, goalId, isGrave)
  sqlite
    .prepare(
      'UPDATE goal_work SET files = ?, files_left = ?, left_behind = ?, not_saved = ?, held = ? WHERE goal_id = ?',
    )
    .run(
      ...[JSON.stringify(files), filesLeft, JSON.stringify(leftBehind)],
      ...[JSON.stringify(notSaved), JSON.stringify(held), goalId],
    )
}
/** Whether the agent was told that nothing can be committed as the copy is. */
export function noteTrouble(sqlite: DatabaseSync, goalId: string, told: boolean): void {
  sqlite
    .prepare('UPDATE goal_work SET trouble_told = ? WHERE goal_id = ?')
    .run(told ? 1 : 0, goalId)
}
/** `names`: the same for the person, a few words each. */
export const noteOpen = (sqlite: DatabaseSync, goalId: string, open: NonNullable<WorkRow['open']>) =>
  sqlite.prepare('UPDATE goal_work SET open = ? WHERE goal_id = ?').run(JSON.stringify(open), goalId) // prettier-ignore
/** What this round has to go on with. */
export const openFor = (sqlite: DatabaseSync, goalId: string, round: number): string[] => {
  const open = workOfGoal(sqlite, goalId)?.open
  return open?.round === round ? open.text : []
}

/** A new one for each round. */
export function newWord(sqlite: DatabaseSync, goalId: string): string {
  const word = randomBytes(4).toString('hex')
  sqlite.prepare('UPDATE goal_work SET word = ? WHERE goal_id = ?').run(word, goalId)
  return word
}

export const openStep = (sqlite: DatabaseSync, goalId: string): StepRow | null =>
  one(
    StepSchema,
    sqlite.prepare("SELECT * FROM goal_steps WHERE goal_id = ? AND state != 'read'").get(goalId),
  )
export const stepOfTurn = (sqlite: DatabaseSync, turnId: string): StepRow | null =>
  one(StepSchema, sqlite.prepare('SELECT * FROM goal_steps WHERE turn_id = ?').get(turnId))
export const lastStepOf = (sqlite: DatabaseSync, partId: string): StepRow | null =>
  one(
    StepSchema,
    sqlite
      .prepare('SELECT * FROM goal_steps WHERE part_id = ? ORDER BY n DESC LIMIT 1')
      .get(partId),
  )
export const stepsOf = (sqlite: DatabaseSync, partId: string): StepRow[] =>
  z
    .array(StepSchema)
    .parse(sqlite.prepare('SELECT * FROM goal_steps WHERE part_id = ? ORDER BY n').all(partId))
/** The database refuses a second open one. */
export function addStep(
  sqlite: DatabaseSync,
  step: { goalId: string; partId: string | null; agentId: string; input: string },
  now: string,
): void {
  sqlite
    .prepare(
      "INSERT INTO goal_steps (goal_id, part_id, agent_id, input, state, created_at) VALUES (?, ?, ?, ?, 'next', ?)",
    )
    .run(step.goalId, step.partId, step.agentId, step.input, now)
}
/** What is there when it begins: its files, and the newest commit. */
export type Before = Pick<StepRow, 'tree' | 'head'>
export function stepGoes(sqlite: DatabaseSync, n: number, turnId: string, { tree, head }: Before) {
  sqlite
    .prepare("UPDATE goal_steps SET state = 'going', turn_id = ?, tree = ?, head = ? WHERE n = ? AND state = 'next'")
    .run(turnId, tree, head, n) // prettier-ignore
}
export const stepRead = (sqlite: DatabaseSync, n: number, given: readonly string[] = []) =>
  sqlite
    .prepare("UPDATE goal_steps SET state = 'read', given = ? WHERE n = ?")
    .run(JSON.stringify(given), n)
/** What the person wrote since it was made stands under it. */
export function stepHears(sqlite: DatabaseSync, step: StepRow, input: string): StepRow {
  sqlite.prepare('UPDATE goal_steps SET input = ? WHERE n = ?').run(input, step.n)
  return { ...step, input }
}
/** Score itself ends its turn. */
export const stepHalted = (sqlite: DatabaseSync, n: number) =>
  sqlite.prepare("UPDATE goal_steps SET halted = 1 WHERE n = ? AND state != 'read'").run(n)
/** Its turn never began: it is given again. */
export const stepAgain = (sqlite: DatabaseSync, n: number) =>
  sqlite
    .prepare("UPDATE goal_steps SET state = 'next', turn_id = NULL, halted = 0 WHERE n = ? AND state = 'going'")
    .run(n) // prettier-ignore
/** The one before it in the same part. */
export const stepBefore = (sqlite: DatabaseSync, step: StepRow): StepRow | null =>
  one(
    StepSchema,
    sqlite
      .prepare('SELECT * FROM goal_steps WHERE part_id = ? AND n < ? ORDER BY n DESC LIMIT 1')
      .get(step.part_id, step.n),
  )
/** What the open step's turn is doing in the queue; `isGone`: it is proven that nothing of it runs any more; `asks`: it stands still until the person answers a request. */
export function runOfStep(
  sqlite: DatabaseSync,
  turnId: string,
): {
  state: string
  runId: string | null
  why: string | null
  isGone: boolean
  asks: boolean
} | null {
  const row = sqlite
    .prepare(
      `SELECT m.state, m.run_id, r.error, r.ended_at IS NOT NULL AND r.terminal_source IS NOT 'unconfirmed' AS gone, r.status IS 'waiting_for_approval' AS asks, (SELECT group_concat(json_extract(p.value, '$.text'), ' ') FROM messages s, json_each(s.parts) p
         WHERE s.id = m.message_id AND json_extract(p.value, '$.kind') = 'text') AS said
       FROM message_runs m LEFT JOIN runs r ON r.id = m.run_id WHERE m.turn_id = ?`,
    )
    .get(turnId)
  if (!row) return null
  const { state, runId, error, gone, asks, said } = z
    .object({
      state: z.string(),
      run_id: z.string().nullable(),
      error: z.string().nullable(),
      ...{ gone: z.int(), asks: z.int() },
      said: z.string().nullable(),
    }) // prettier-ignore
    .transform(({ run_id: runId, ...rest }) => ({ ...rest, runId }))
    .parse(row)
  // One that never began says why in its message alone.
  return {
    state,
    runId,
    why: error ?? (runId === null ? said : null),
    isGone: gone === 1,
    asks: asks === 1,
  }
}
/** The step `s` counts as a turn of its round. */
export const COUNTS = `s.status IS 'completed' AND s.halted = 0 AND coalesce((SELECT instr(t.input, '${LOOK_AGAIN}')
  FROM goal_steps t WHERE t.part_id = s.part_id AND t.n > s.n ORDER BY t.n LIMIT 1), 0) != 1`
/** Turns of the round that came to their end. One that was cut off, failed or had no memory for the app is given again, so it doesn't count. */
export const turnsDone = (sqlite: DatabaseSync, goal: Pick<GoalRow, 'id' | 'round'>): number =>
  Number(
    sqlite
      .prepare(
        `SELECT count(*) AS n FROM goal_steps s JOIN goal_parts p ON p.id = s.part_id
         WHERE p.goal_id = ? AND p.round = ? AND ${COUNTS}`,
      )
      .get(goal.id, goal.round)!['n'],
  )
/** Its files are others than before: so whoever worked has changed them, and no tick from before holds. */
export function noteChange(
  sqlite: DatabaseSync,
  goal: GoalRow,
  partId: string,
  tree: string,
  now: string,
): void {
  sqlite.prepare('UPDATE goal_parts SET changed = 1, commit_id = ? WHERE id = ?').run(tree, partId)
  updateGoal(sqlite, goal.id, { commit_id: tree, news: goal.news + 1 }, now)
}

// ---------------------------------------------------------------- what the person writes meanwhile

/** The goal that a chat's messages go to: one that was started. */
export const goalAt = (sqlite: DatabaseSync, chatJobId: string): string | null => {
  const row = sqlite
    .prepare("SELECT id FROM goals WHERE job_id = ? AND state IN ('waiting', 'running', 'paused')")
    .get(chatJobId)
  return row === undefined ? null : String(row['id'])
}
/** It is told with the next step. */
export function keepWords(
  sqlite: DatabaseSync,
  { goalId, messageId, text }: { goalId: string; messageId: string; text: string },
): void {
  sqlite
    .prepare('INSERT OR IGNORE INTO goal_words (message_id, goal_id, text) VALUES (?, ?, ?)')
    .run(messageId, goalId, text)
}
const WordsSchema = z.array(z.object({ message_id: z.string(), text: z.string() }))
/** Not those whose message was deleted meanwhile. */
export const wordsLeft = (sqlite: DatabaseSync, goalId: string) =>
  WordsSchema.parse(
    sqlite
      .prepare(
        `SELECT w.message_id, w.text FROM goal_words w JOIN messages m ON m.id = w.message_id AND m.deleted_at IS NULL
         WHERE w.goal_id = ? AND w.told_at IS NULL ORDER BY w.rowid`,
      )
      .all(goalId),
  )
/** What was told in this round to an agent that has left before it was done with it: the next one hears it again. */
export function giveWordsBack(sqlite: DatabaseSync, goal: Pick<GoalRow, 'id' | 'round'>): void {
  sqlite
    .prepare(
      `UPDATE goal_words SET told_at = NULL WHERE goal_id = ?1
         AND told_at >= (SELECT started_at FROM goal_rounds WHERE goal_id = ?1 AND round = ?2)`,
    )
    .run(goal.id, goal.round)
}
export function takeWords(sqlite: DatabaseSync, goalId: string, now: string): string[] {
  const words = wordsLeft(sqlite, goalId)
  const told = sqlite.prepare('UPDATE goal_words SET told_at = ? WHERE message_id = ?')
  for (const { message_id } of words) told.run(now, message_id)
  return words.map(({ text }) => text)
}

// ---------------------------------------------------------------- how rounds ended

const RoundEndSchema = z.object({
  ...{ round: z.int(), commit_id: z.string().nullable(), words: z.string(), files: z.int() },
  ...{ nothing_left: z.int(), started_at: z.string(), ended_at: z.string().nullable() },
  not_saved: NamedSchema,
})
export type RoundEnd = z.infer<typeof RoundEndSchema>
export const roundEnds = (sqlite: DatabaseSync, goalId: string): RoundEnd[] =>
  z.array(RoundEndSchema).parse(
    sqlite
      .prepare(
        `SELECT e.*, r.started_at, r.ended_at FROM goal_round_ends e
         JOIN goal_rounds r ON r.goal_id = e.goal_id AND r.round = e.round WHERE e.goal_id = ? ORDER BY e.round`,
      )
      .all(goalId),
  )
export function putRoundEnd(
  sqlite: DatabaseSync,
  goal: Pick<GoalRow, 'id' | 'round'>,
  end: { commit: string | null; words: string; files: number; nothingLeft: boolean } & Pick<
    SavedPlace,
    'notSaved'
  >,
): void {
  sqlite
    .prepare(
      'INSERT OR REPLACE INTO goal_round_ends (goal_id, round, commit_id, words, files, nothing_left, not_saved) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      ...[goal.id, goal.round, end.commit, end.words, end.files, end.nothingLeft ? 1 : 0],
      JSON.stringify(end.notSaved ?? []),
    )
}
