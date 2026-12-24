import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { decodeText } from '../workspace/workspace-content.ts'
import { WorkspaceError } from '../workspace/policy.ts'
import { etagOf, MAX_TEXT_BYTES, type Workspace } from '../workspace/workspace.ts'
import { leftBy, type RunText, type RunTexts } from './run-texts.ts'
import { textAfter, textBefore, type Text } from './undo-run.ts'

// One file that a run changed: how it stands now, and what undoing or bringing back would make of it. From what was kept of it
// (RT.U4-12), or, for the coding programs and older runs, from the recorded changes (RT.U4-9).

/** What is noted of a file once a step that changed it is stored, or once it was undone. */
const NoteSchema = z.object({
  path: z.string(),
  folder: z.string(),
  left_etag: z.string().nullable(),
  undone_etag: z.string().nullable(),
  undone_at: z.string().nullable(),
})
export type FileNote = z.infer<typeof NoteSchema>
export const fileNotes = (sqlite: DatabaseSync, runId: string): Map<string, FileNote> =>
  new Map(
    sqlite
      .prepare('SELECT * FROM run_files WHERE run_id = ?')
      .all(runId)
      .map((row) => NoteSchema.parse(row))
      .map((row) => [row.path, row]),
  )

/** A file as it is; without `bytes` there is none. */
export interface Now {
  etag: string | null
  bytes: Buffer | null
  mode: number | undefined
}
/** `undefined`: it can't be read here, or it is larger than what an agent or a person writes. */
export async function look(workspace: Workspace, path: string): Promise<Now | undefined> {
  try {
    const file = await workspace.read(path, { download: true })
    if (file.kind !== 'download' || file.bytes.length > MAX_TEXT_BYTES) return undefined
    return { etag: etagOf(file.bytes), bytes: file.bytes, mode: file.mode }
  } catch (error) {
    if (!(error instanceof WorkspaceError)) throw error
    return error.status === 404 ? { etag: null, bytes: null, mode: undefined } : undefined
  }
}
export const isText = ({ bytes }: Now): boolean => bytes === null || decodeText(bytes) !== null

export interface Stand {
  path: string
  /** Its recorded changes, in their order. */
  diffs: string[]
  now: Now
  note: FileNote | undefined
  kept: RunText | undefined
}
export const leftOf = ({ note, kept, now }: Stand): string | null =>
  kept && !note?.undone_at ? leftBy(kept, now.etag) : (note?.left_etag ?? null)
export const isUndone = ({ note, now }: Stand): boolean =>
  note !== undefined && note.undone_at !== null && now.etag === note.undone_etag
/** Score was killed before the run's only write of this file: there is nothing to tell of it. */
export const isUntouched = ({ kept, note, now, diffs }: Stand): boolean =>
  diffs.length === 0 &&
  !note?.undone_at &&
  kept?.settled === 0 &&
  now.etag === kept.was_etag &&
  now.etag === kept.before_etag

/** A name in a sentence: the end of a path says more than its beginning. */
export const called = (path: string) => `“${path.length > 60 ? `…${path.slice(-59)}` : path}”`

/** What the file becomes, null for none; or why nobody knows. `mode`: of a file that comes back. */
export type Target = { to: Buffer | null; mode?: number | undefined } | { why: string }

/** Why there is no text from before the run, or null: it is kept, or there was no file. */
export function noCopyOf({ before, path }: RunText): string | null {
  if (before === 'key') return `${called(path)} may hold a key, so Score kept no copy of it.`
  if (before === 'full') return `Score had no room to keep what was in ${called(path)} before.`
  if (before === 'lost') return `Score couldn’t keep what was in ${called(path)} before.`
  return null
}
export const copyWent = (path: string) =>
  `Score kept what was in ${called(path)} for 7 days, or until it needed the room.`

async function fromKept(
  texts: Pick<RunTexts, 'text'>,
  one: Stand & { kept: RunText },
  back: boolean,
): Promise<Target> {
  const { kept, now, path } = one
  const etag = back ? leftOf(one) : kept.before_etag
  // Also when it ends as it began: the run may have written over the other's text.
  if (!back && kept.others)
    return { why: `something else changed ${called(path)} too while the agent worked.` }
  if (now.etag === etag) return { to: now.bytes }
  const why = back ? null : noCopyOf(kept)
  if (why !== null) return { why }
  if (etag === null) return { to: null }
  const to = await texts.text(kept, back ? 'after' : 'before', etag)
  return to ? { to, mode: kept.mode ?? undefined } : { why: copyWent(path) }
}

function fromChanges({ path, diffs, now, note }: Stand, back: boolean): Target {
  // Not every text comes out of its characters as it was: one with a mark at its start, say.
  const text: Text | undefined = now.bytes === null ? null : (decodeText(now.bytes) ?? undefined)
  if (text === undefined || (text !== null && !Buffer.from(text).equals(now.bytes!)))
    return { why: `${called(path)} has characters that Score can’t write back exactly.` }
  const found = (back ? textAfter : textBefore)(diffs, text)
  const to = typeof found === 'string' ? Buffer.from(found) : found
  // Bringing back ends at what the run left, or nowhere.
  if (to === undefined || (back && (to === null ? null : etagOf(to)) !== note?.left_etag))
    return { why: `Score doesn’t know what was in ${called(path)} before.` }
  return { to }
}

export const targetOf = (
  texts: Pick<RunTexts, 'text'>,
  one: Stand,
  back: boolean,
): Promise<Target> => {
  const { kept } = one
  return kept ? fromKept(texts, { ...one, kept }, back) : Promise.resolve(fromChanges(one, back))
}
