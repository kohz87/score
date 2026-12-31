import type { CodeRunChanges, CodeRunDiff, CodeRunFile, FolderRef } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { newestPart } from '../domain/reply-parts.ts'
import { runPlace } from '../domain/run-place.ts'
import { editorFramesOf } from '../domain/watch-read.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { withKeyedLock } from '../keyed-lock.ts'
import type { AgentWorkspaces } from '../workspace/agent-workspace.ts'
import { WorkspaceError } from '../workspace/policy.ts'
import { etagOf, type Workspace, type WriteOptions } from '../workspace/workspace.ts'
import type { CodeChanged } from './changed.ts'
import { isClosed, type CodeFolders, type OpenFiles } from './folders.ts'
import type { GitFolder } from './git/git-run.ts'
import { KEEP_COPY_MS } from './kept-copies.ts'
import { pathIn } from './presence.ts'
import { compareRun, linesOfDiff } from './run-compare.ts'
import {
  called,
  fileNotes,
  isText,
  isUndone,
  isUntouched,
  leftOf,
  look,
  targetOf,
  type Now,
  type Stand,
} from './run-files.ts'
import { isProject } from '../domain/workspaces.ts'
import { folderOfRun } from './run-folder.ts'
import type { RunTexts } from './run-texts.ts'

// "Changed 2 files" under an agent's message, with "Undo these changes" (RT.U4-9). What a run left in a file is noted when the
// step that changed it is stored, and by Score's own file tools before they write (RT.U4-12). Undoing is offered only while
// every file is still exactly that, and writes over nothing else.

export interface RunChangesDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'onCommitted'>
  folders: Pick<CodeFolders, 'openFiles' | 'sameFolder'>
  agents: Pick<AgentWorkspaces, 'alias'>
  changed: Pick<CodeChanged, 'tell'>
  texts: Pick<RunTexts, 'of' | 'text' | 'keepAfter'>
  clock(this: void): number
  /** Of these files those that Git knows as programs, for one that comes back is a new file. */
  executable(this: void, folder: GitFolder, paths: readonly string[]): Promise<ReadonlySet<string>>
  onError(this: void, error: unknown): void
}
export interface RunChanges {
  /** Null: there is no such message, or its run changed no file. */
  of(messageId: string): Promise<CodeRunChanges | null>
  /** All that the run changed in one of its files, for a person who may open it now. Null: nothing is known of it. */
  diffOf(messageId: string, path: string): Promise<CodeRunDiff | null>
  /** Undo, or bring back what was undone. All files, or none. */
  turn(messageId: string, to: 'undone' | 'stands'): Promise<CodeRunChanges>
  /** Where a file lies that a run changed, by the name the agent gave it. Null: nobody knows, or Score doesn't open it. */
  placeOf(runId: string, path: string): Promise<CodeRunFile | null>
  /** Once what is stored by now has been looked at. */
  idle(): Promise<void>
  close(): Promise<void>
}

const STEPS_MAX = 500
const FILES_MAX = 100
/** What the card shows of all files together. */
const LINES_MAX = 40
const LINE_MAX = 400
const CHANGED = 'Changed since. Look in Code.'
const NO_COPY = 'Score couldn’t keep a copy, so nothing was undone. The disk may be full.'

const Run = z.object({
  ...{ run_id: z.string(), agent_id: z.string(), state: z.string() },
})
const short = (line: string) => (line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)}…` : line)
/** The answer to a request that changes something is stored for a day, and no kept text may lie in a table (U4-12e). */
const withoutLines = (answer: CodeRunChanges): CodeRunChanges => ({
  ...answer,
  files: answer.files.map((file) => ({
    ...file,
    lines: [],
    more: file.more || file.lines.length > 0,
  })),
})

interface Step {
  one: Stand
  now: Now
  to: Buffer | null
  mode: number | undefined
}

export function createRunChanges(deps: RunChangesDeps): RunChanges {
  const { db, ingest, folders, agents, changed, texts, clock, onError } = deps
  let closed = false

  /** The folder a run worked in, opened; the agent's own ref first, for that is how the person knows it. */
  async function folderOf(agentId: string, runId: string) {
    const place = db.read((sqlite) => folderOfRun(sqlite, agentId, runId))
    const refs = await folders.sameFolder(place)
    const own = `agent:${agentId}`
    const ref: FolderRef | undefined = refs.includes(own) ? own : refs[0]
    if (ref === undefined) return null
    const files = await folders.openFiles(ref)
    return isClosed(files) ? null : { ref, files }
  }
  const named = (agentId: string, { root }: OpenFiles, path: string) => {
    const alias = agents.alias(agentId)
    return pathIn(path, alias === null ? [root] : [alias, root])
  }

  // One after the other: the last look at a file is the one after the last step.
  let looking = Promise.resolve()
  async function note(agentId: string, runId: string, path: string, at: string): Promise<void> {
    const folder = await folderOf(agentId, runId)
    const file = folder && named(agentId, folder.files, path)
    if (!folder || !file) return
    const now = await look(folder.files.workspace, file)
    db.tx((sqlite) => {
      if (!now || !isText(now))
        sqlite.prepare('DELETE FROM run_files WHERE run_id = ? AND path = ?').run(runId, file)
      else
        sqlite
          .prepare(
            `INSERT INTO run_files (run_id, folder, path, left_etag, at) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT DO UPDATE SET folder = excluded.folder, left_etag = excluded.left_etag, at = excluded.at,
               undone_etag = NULL, undone_at = NULL`,
          )
          .run(runId, folder.files.key, file, now.etag, at)
    })
  }
  const quiet = ingest.onCommitted((events) => {
    for (const event of events) {
      if (event.type !== 'watch.frame' || closed) continue
      const { agentId, runId, editor, at } = event.data
      if (!editor || runId === null) continue
      const { path } = editor
      looking = looking.then(() => note(agentId, runId, path, at)).catch(onError)
    }
  })

  /** What a message's run did, whichever part of its reply the message is, and how each of its files stands now. */
  async function read(messageId: string) {
    const run = db.read((sqlite) => {
      const row = sqlite
        .prepare('SELECT run_id, agent_id, state FROM message_runs WHERE message_id = ?')
        .get(newestPart(sqlite, messageId))
      return Run.safeParse(row).data
    })
    if (!run) return null
    await looking
    const { run_id: runId, agent_id: agentId } = run
    const inCopy = db.read((sqlite) => {
      const place = runPlace(sqlite, agentId, runId)
      return 'path' in place && !isProject(sqlite, place.path)
    })
    const frames = db.read((sqlite) => editorFramesOf(sqlite, runId, STEPS_MAX))
    const kept = new Map(texts.of(runId).map((row) => [row.path, row]))
    // Steps are told for 7 days, and so are files whose step was never stored because Score was killed.
    const isRecent = [...kept.values()].some((row) => Date.parse(row.at) > clock() - KEEP_COPY_MS)
    if (frames?.length === 0 && !isRecent) return null
    const folder = await folderOf(agentId, runId)

    const byName = new Map<string, string[]>()
    for (const { path, diff } of frames ?? []) {
      // A file outside the folder is told by the agent's own name for it.
      const name = (folder && named(agentId, folder.files, path)) ?? path
      byName.set(name, [...(byName.get(name) ?? []), diff])
    }
    const notes = db.read((sqlite) => fileNotes(sqlite, runId))
    const files: { path: string; diffs: string[]; stand: Stand | undefined }[] = []
    const stand: Stand[] = []
    let isChanged = false
    for (const path of new Set([...byName.keys(), ...kept.keys()])) {
      const diffs = byName.get(path) ?? []
      const inside = folder && named(agentId, folder.files, path) === path
      const now = inside && files.length < FILES_MAX && (await look(folder.files.workspace, path))
      const one = now
        ? { path, diffs, now, note: notes.get(path), kept: kept.get(path) }
        : undefined
      if (one && isUntouched(one)) continue
      files.push({ path, diffs, stand: one })
      // Without what was kept only a text can be judged.
      if (one && (one.kept || isText(one.now))) stand.push(one)
      else isChanged = true
    }
    if (files.length === 0) return null
    // What a command wrote is in no diff, and nothing here takes it back.
    const commands = db.read(
      (sqlite) =>
        sqlite
          .prepare("SELECT 1 FROM watch_frames WHERE run_id = ? AND surface = 'terminal' LIMIT 1")
          .get(runId) !== undefined,
    )
    const compared = async (file: (typeof files)[number]) => {
      const { diff, why } = await compareRun(texts, folder?.files ?? null, file)
      return { diff, why, lines: linesOfDiff(diff) }
    }
    const answer = async (
      state: CodeRunChanges['state'],
      reason: string | null = null,
    ): Promise<CodeRunChanges> => {
      let room = LINES_MAX
      const told: CodeRunChanges['files'] = []
      for (const file of files.slice(0, FILES_MAX)) {
        const { path } = file
        const { lines: known, why } = await compared(file)
        const lines = known ?? []
        const shown = lines.slice(0, room).map(short)
        room -= shown.length
        const inside = folder !== null && named(agentId, folder.files, path) === path
        // Compared, and nothing is different: that is known too.
        const count = (sign: string) =>
          known === null && why !== null ? null : lines.filter((line) => line[0] === sign).length
        const more = lines.length > shown.length
        told.push({ path, inside, lines: shown, more, added: count('+'), removed: count('-') })
      }
      return {
        ...{ reason, commands },
        ...{ state, folder: folder?.ref ?? null, count: files.length, files: told },
      }
    }
    const diffOf = async (path: string) => {
      const file = files.find((one) => one.path === path)
      return file ? compared(file) : null
    }
    let back = false
    const unknown = (why: string) => ({
      ...{ diffOf, state: 'unknown' as const, steps: null, folder: undefined },
      answer: () => answer('unknown', `Can’t be ${back ? 'brought back' : 'undone'} here: ${why}`),
    })
    if (run.state !== 'completed' && run.state !== 'failed')
      return unknown('the agent hasn’t finished.')
    if (!folder)
      return unknown(
        inCopy
          ? 'the work is in a copy of the project. Write in the chat what should go back.'
          : 'Score can’t open the folder.',
      )
    if (!frames || files.length > FILES_MAX) return unknown('there are too many changes.')

    for (const { path } of files) {
      if (named(agentId, folder.files, path) !== path)
        return unknown(`${called(path)} isn’t in this folder.`)
      if ((kept.get(path) ?? notes.get(path))?.folder !== folder.files.key)
        return unknown(`Score doesn’t know how the agent left ${called(path)}.`)
    }
    const undone = !isChanged && stand.every(isUndone)
    back = undone
    if (isChanged || !stand.every((one) => one.now.etag === leftOf(one) || isUndone(one)))
      return { answer, diffOf, state: 'changed' as const, steps: null }

    // Those that are undone already, when the last time ended in the middle, stay as they are.
    const all: Step[] = []
    for (const one of undone ? stand : stand.filter((each) => !isUndone(each))) {
      const target = await targetOf(texts, one, undone)
      if ('why' in target) return unknown(target.why)
      all.push({ one, now: one.now, to: target.to, mode: target.mode })
    }
    const steps = all.filter(({ now, to }) => etagOrNull(to) !== now.etag)
    if (steps.length === 0) return unknown('the files are the same as before.')
    const state = undone ? ('undone' as const) : ('stands' as const)
    return { answer, diffOf, state, steps, all, folder: folder.files, ref: folder.ref, runId }
  }

  return {
    async of(messageId) {
      const found = await read(messageId)
      return found && found.answer(found.state)
    },

    async diffOf(messageId, path) {
      const found = await (await read(messageId))?.diffOf(path)
      return found ? { path, diff: found.diff, why: found.why } : null
    },

    async turn(messageId, to) {
      const first = await read(messageId)
      if (!first) throw new HttpError(404, 'not_found', 'Couldn’t find these changes any more.')
      // Two windows, or two messages about one folder.
      return withKeyedLock(`run-changes:${first.folder?.key ?? messageId}`, async () => {
        const found = await read(messageId)
        if (found?.state === to) return withoutLines(await found.answer(to))
        if (!found?.steps) throw new HttpError(409, 'conflict', CHANGED)
        const { steps, all, folder, ref, runId } = found
        if (to === 'undone') {
          // First what the run left, so that it can come back.
          for (const { one, now } of steps)
            if (one.kept && now.bytes !== null)
              await texts
                .keepAfter(one.kept, { bytes: now.bytes, mode: now.mode! })
                .catch((error: unknown) => {
                  onError(error)
                  throw new HttpError(409, 'conflict', NO_COPY)
                })
          // Then the note: whatever stops in between, each file is known as undone or as it was. Those that are the same as
          // before are noted too, or the others couldn't come back.
          const at = new Date(clock()).toISOString()
          db.tx((sqlite) => {
            const note = sqlite.prepare(
              `INSERT INTO run_files (run_id, folder, path, left_etag, undone_etag, undone_at, at) VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT DO UPDATE SET left_etag = excluded.left_etag, undone_etag = excluded.undone_etag,
                 undone_at = excluded.undone_at`,
            )
            for (const { one, now, to: text } of all)
              note.run(runId, folder.key, one.path, now.etag, etagOrNull(text), at, at)
          })
        }
        // What was kept knows its rights; of the others Git knows which are programs.
        const made = steps.filter(({ one, now, to }) => !one.kept && !now.bytes && to)
        const programs =
          made.length === 0
            ? new Set<string>()
            : await deps
                .executable(
                  { ref, root: folder.root, key: folder.key },
                  made.map(({ one }) => one.path),
                )
                // Without it the file comes back all the same.
                .catch(() => new Set<string>())
        const done: Step[] = []
        try {
          for (const step of steps) {
            const { path } = step.one
            const options = { mode: step.mode, executable: programs.has(path) }
            await put(folder.workspace, path, step.now.etag, step.to, options)
            done.push(step)
          }
        } catch (error) {
          for (const { one, now, to: made } of done)
            await put(folder.workspace, one.path, etagOrNull(made), now.bytes, {
              mode: now.mode,
            }).catch(onError)
          if (error instanceof WorkspaceError) throw new HttpError(409, 'conflict', CHANGED)
          throw error
        } finally {
          if (done.length > 0) changed.tell(folder.key)
        }
        const after = await read(messageId)
        return withoutLines(await (after ?? found).answer(after?.state ?? to))
      })
    },
    async placeOf(runId, path) {
      const value = db.read((sqlite) =>
        sqlite.prepare('SELECT agent_id FROM watch_frames WHERE run_id = ? LIMIT 1').get(runId),
      )
      if (!value) return null
      const agentId = String(value['agent_id'])
      const folder = await folderOf(agentId, runId)
      const inside = folder && named(agentId, folder.files, path)
      return inside ? { folder: folder.ref, path: inside } : null
    },
    async idle() {
      await looking
    },
    async close() {
      closed = true
      quiet()
      await looking
    },
  }
}

const etagOrNull = (bytes: Buffer | null): string | null => bytes && etagOf(bytes)

/** Only while the file is what `etag` says; null: while there is none. */
async function put(
  workspace: Workspace,
  path: string,
  etag: string | null,
  bytes: Buffer | null,
  options: WriteOptions,
) {
  if (bytes !== null) await workspace.write(path, bytes, etag, { ...options, folders: true })
  else if (etag !== null) await workspace.remove(path, false, etag)
}
