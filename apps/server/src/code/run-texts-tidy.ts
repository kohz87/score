import type { FolderRef } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { isClosed, type CodeFolders } from './folders.ts'
import { KEEP_COPY_MS, untilOf } from './kept-copies.ts'
import { isGone } from './remote/old-copies.ts'
import { runTextRows, type RunText, type RunTexts } from './run-texts.ts'
import { KEPT_MS } from './tidy.ts'

// What Score keeps of files before an agent's writes goes with the agent, the chat or the folder it was in, and after its days
// (RT.U4-12).

const HOUR = 60 * 60_000
/** While a run goes on its rows stay, whatever happens: without them its next write would take a later text for the first. */
const IS_OVER = `NOT EXISTS (SELECT 1 FROM runs
  WHERE id = run_texts.run_id AND status IN ('queued', 'running', 'waiting_for_approval'))`
/** Those without a message any more, or whose message was deleted for longer than a person thinks about it. */
const WITHOUT_CHAT = `WHERE ${IS_OVER} AND NOT EXISTS (SELECT 1 FROM message_runs mr JOIN messages m
      ON m.id = mr.message_id OR m.id IN (SELECT message_id FROM reply_parts WHERE turn_id = mr.turn_id)
    WHERE mr.run_id = run_texts.run_id AND (m.deleted_at IS NULL OR m.deleted_at > ?))`

export interface RunTextsTidyDeps {
  db: ScoreDb
  texts: Pick<RunTexts, 'copies'>
  folders: Pick<CodeFolders, 'sameFolder' | 'openFiles'>
  clock(this: void): number
}

/** Only when it is known: a folder that can't be opened right now, on a disk that isn't there, is not gone. */
async function isFolderGone(
  { db, folders }: RunTextsTidyDeps,
  { folder, agent_id: agentId }: RunText,
): Promise<boolean> {
  const own: FolderRef = `agent:${agentId}`
  if (db.read((sqlite) => isGone(sqlite, own))) return true
  const now = await folders.openFiles(own)
  if (isClosed(now) || now.key === folder) return false
  const others = await folders.sameFolder(folder)
  return db.read((sqlite) => others.every((ref) => isGone(sqlite, ref)))
}

/** At the start, every hour, and when an agent or a chat is removed. Answers with how many files' rows went. */
export async function tidyRunTexts(deps: RunTextsTidyDeps): Promise<number> {
  const { db, texts, clock } = deps
  const { copies } = texts
  const iso = (ms: number) => new Date(ms).toISOString()
  const gone = db.read((sqlite) => [
    ...runTextRows(sqlite, WITHOUT_CHAT, iso(clock() - HOUR)),
    ...runTextRows(sqlite, `WHERE ${IS_OVER} AND at < ?`, iso(clock() - KEPT_MS)),
  ])
  const asked = new Map<string, Promise<boolean>>()
  for (const row of db.read((sqlite) => runTextRows(sqlite, `WHERE ${IS_OVER}`))) {
    const key = `${row.agent_id} ${row.folder}`
    const answer = asked.get(key) ?? isFolderGone(deps, row)
    asked.set(key, answer)
    if (await answer) gone.push(row)
  }
  const went = db.tx((sqlite) => {
    const one = sqlite.prepare('DELETE FROM run_texts WHERE run_id = ? AND path = ?')
    return gone.reduce((sum, row) => sum + Number(one.run(row.run_id, row.path).changes), 0)
  })
  await copies.tidy()
  // Without a row: of those that just went, or Score was killed between the copy and its row. A young one may be getting its own.
  const used = new Set(
    db
      .read((sqlite) => runTextRows(sqlite))
      .flatMap(({ before_copy, after_copy }) => [before_copy, after_copy]),
  )
  const dropped = new Set(gone.flatMap((row) => [row.before_copy, row.after_copy]))
  for (const { folder, name } of await copies.names()) {
    const isOld = untilOf(name) - KEEP_COPY_MS < clock() - HOUR
    if (!used.has(name) && (isOld || dropped.has(name))) await copies.drop(folder, name)
  }
  return went
}
