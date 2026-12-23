import { isFileToOpen } from '@score/contract'
import type { ScoreDb } from '../../../db/index.ts'
import type { Difference } from '../../../workspace/folder-look.ts'
import { stepOf } from '../tool-views.ts'

/** Files kept of one command: what a person would open first, then the ones nearest to the top. */
export const COMMAND_FILES = 500

/** `<runId>:<step>:<call>`, as `turn-tools.ts` makes it. */
function placeOf(requestId: string): { runId: string; seq: number } | null {
  const [, runId, step, call] = /^(.+):(\d+):(\d+)$/s.exec(requestId) ?? []
  return runId === undefined
    ? null
    : { runId, seq: stepOf({ step: Number(step), call: Number(call) }).seq }
}

const depthOf = (file: string) => file.split('/').length
const firstToOpen = (a: string, b: string) =>
  Number(isFileToOpen(b)) - Number(isFileToOpen(a)) ||
  depthOf(a) - depthOf(b) ||
  (a < b ? -1 : a > b ? 1 : 0)

/**
 * Writes down what one command did to its folder. A command that is told about twice (it went on after its end) has the
 * later answer, which knows more. Without its step, which was deleted meanwhile, there is nothing to write.
 */
export function recordFiles(
  db: ScoreDb,
  {
    requestId,
    folder,
    at,
    files,
    more,
  }: {
    requestId: string
    folder: string
    at: string
    files: ReadonlyMap<string, Difference>
    /** The folder wasn't looked at as a whole. */
    more: boolean
  },
): void {
  const place = placeOf(requestId)
  // SQLite would keep half a character as another one, and a NUL can end the text.
  const named = [...files.keys()].filter((file) => file.isWellFormed() && !file.includes('\0'))
  const kept = named.sort(firstToOpen).slice(0, COMMAND_FILES)
  const cut = more || kept.length < files.size
  if (place === null) return
  const { runId, seq } = place
  db.tx((sqlite) => {
    if (!sqlite.prepare('SELECT 1 FROM tool_calls WHERE run_id = ? AND seq = ?').get(runId, seq))
      return
    sqlite.prepare('DELETE FROM command_looks WHERE run_id = ? AND seq = ?').run(runId, seq)
    if (kept.length === 0 && !cut) return
    sqlite
      .prepare('INSERT INTO command_looks (run_id, seq, folder, at, more) VALUES (?, ?, ?, ?, ?)')
      .run(runId, seq, folder, at, cut ? 1 : 0)
    const add = sqlite.prepare(
      'INSERT INTO command_files (run_id, seq, path, what) VALUES (?, ?, ?, ?)',
    )
    for (const file of kept) add.run(runId, seq, file, files.get(file)!)
  })
}
