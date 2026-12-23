import type { CodeRunChanges, CodeRunFile, FolderRef } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { editorFramesOf } from '../domain/watch-read.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { withKeyedLock } from '../keyed-lock.ts'
import type { AgentWorkspaces } from '../workspace/agent-workspace.ts'
import { WorkspaceError } from '../workspace/policy.ts'
import { etagOf, type Workspace } from '../workspace/workspace.ts'
import type { CodeChanged } from './changed.ts'
import { isClosed, type CodeFolders, type OpenFiles } from './folders.ts'
import type { GitFolder } from './git/git-run.ts'
import { pathIn } from './presence.ts'
import { folderOfRun } from './run-folder.ts'
import { textAfter, textBefore, type Text } from './undo-run.ts'

// "Changed 2 files" under an agent's message, with "Undo these changes" (RT.U4-9). What a run left in a file is noted when the
// step that changed it is stored. Undoing is offered only while every file is still exactly that, and writes over nothing else.

export interface RunChangesDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'onCommitted'>
  folders: Pick<CodeFolders, 'openFiles' | 'sameFolder'>
  agents: Pick<AgentWorkspaces, 'alias'>
  changed: Pick<CodeChanged, 'tell'>
  /** Of these files those that Git knows as programs, for one that comes back is a new file. */
  executable(this: void, folder: GitFolder, paths: readonly string[]): Promise<ReadonlySet<string>>
  onError(this: void, error: unknown): void
}
export interface RunChanges {
  /** Null: there is no such message, or its run changed no file. */
  of(messageId: string): Promise<CodeRunChanges | null>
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

const Run = z.object({ run_id: z.string(), agent_id: z.string(), state: z.string() })
const Row = z.object({
  path: z.string(),
  folder: z.string(),
  left_etag: z.string().nullable(),
  undone_etag: z.string().nullable(),
  undone_at: z.string().nullable(),
})
type Row = z.infer<typeof Row>

/** A name in a sentence: the end of a path says more than its beginning. */
const called = (path: string) => `“${path.length > 60 ? `…${path.slice(-59)}` : path}”`

/** A file as it is now. `undefined`: it can't be read as text, or not written back byte for byte. */
interface Now {
  etag: string | null
  text: Text | undefined
}
async function look(workspace: Workspace, path: string): Promise<Now | undefined> {
  try {
    const file = await workspace.read(path)
    if (file.kind !== 'text') return undefined
    const same = etagOf(Buffer.from(file.content)) === file.etag
    return { etag: file.etag, text: same ? file.content : undefined }
  } catch (error) {
    if (!(error instanceof WorkspaceError)) throw error
    return error.status === 404 ? { etag: null, text: null } : undefined
  }
}

/** What a person reads of a diff: its lines, without the names and numbers. */
const linesToRead = (diff: string): string[] =>
  diff
    .split('\n')
    .filter((line) => /^[ +-]/.test(line) && !/^(?:---|\+\+\+) /.test(line))
    .map((line) => (line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)}…` : line))

interface Step {
  path: string
  now: Now
  to: Text
}
type Files = { path: string; diffs: string[] }[]

export function createRunChanges(deps: RunChangesDeps): RunChanges {
  const { db, ingest, folders, agents, changed, onError } = deps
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
      if (!now)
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

  /** What a message's run did, and how each of its files stands now. */
  async function read(messageId: string) {
    const run = db.read((sqlite) => {
      const row = sqlite
        .prepare('SELECT run_id, agent_id, state FROM message_runs WHERE message_id = ?')
        .get(messageId)
      return Run.safeParse(row).data
    })
    if (!run) return null
    await looking
    const { run_id: runId, agent_id: agentId } = run
    const frames = db.read((sqlite) => editorFramesOf(sqlite, runId, STEPS_MAX))
    if (frames?.length === 0) return null
    const folder = await folderOf(agentId, runId)

    const byName = new Map<string, string[]>()
    for (const { path, diff } of frames ?? []) {
      // A file outside the folder is told by the agent's own name for it.
      const name = (folder && named(agentId, folder.files, path)) ?? path
      byName.set(name, [...(byName.get(name) ?? []), diff])
    }
    const files: Files = [...byName].map(([path, diffs]) => ({ path, diffs }))
    // What a command wrote is in no diff, and nothing here takes it back.
    const commands = db.read(
      (sqlite) =>
        sqlite
          .prepare("SELECT 1 FROM watch_frames WHERE run_id = ? AND surface = 'terminal' LIMIT 1")
          .get(runId) !== undefined,
    )
    const answer = (
      state: CodeRunChanges['state'],
      reason: string | null = null,
    ): CodeRunChanges => {
      let room = LINES_MAX
      return {
        ...{ reason, commands },
        ...{ state, folder: folder?.ref ?? null, count: files.length },
        files: files.slice(0, FILES_MAX).map(({ path, diffs }) => {
          const lines = diffs.flatMap(linesToRead)
          const shown = lines.slice(0, room)
          room -= shown.length
          const inside = folder !== null && named(agentId, folder.files, path) === path
          return { path, inside, lines: shown, more: lines.length > shown.length }
        }),
      }
    }
    let back = false
    const unknown = (why: string) => ({
      ...{ state: 'unknown' as const, steps: null, folder: undefined },
      answer: () => answer('unknown', `Can’t be ${back ? 'brought back' : 'undone'} here: ${why}`),
    })
    if (run.state !== 'completed' && run.state !== 'failed')
      return unknown('the agent hasn’t finished.')
    if (!folder) return unknown('Score can’t open the folder.')
    if (!frames || files.length > FILES_MAX) return unknown('there are too many changes.')

    const rows = new Map(
      db
        .read((sqlite) => sqlite.prepare('SELECT * FROM run_files WHERE run_id = ?').all(runId))
        .map((row) => Row.parse(row))
        .map((row) => [row.path, row]),
    )
    const { workspace, key } = folder.files
    const stand: { file: Files[number]; row: Row; now: Now }[] = []
    for (const file of files) {
      const row = rows.get(file.path)
      if (named(agentId, folder.files, file.path) !== file.path)
        return unknown(`${called(file.path)} isn’t in this folder.`)
      if (row?.folder !== key)
        return unknown(`Score doesn’t know how the agent left ${called(file.path)}.`)
      const now = await look(workspace, file.path)
      if (!now) return { answer, state: 'changed' as const, steps: null }
      stand.push({ file, row, now })
    }
    const isLeft = ({ row, now }: (typeof stand)[number]) => now.etag === row.left_etag
    const isUndone = ({ row, now }: (typeof stand)[number]) =>
      row.undone_at !== null && now.etag === row.undone_etag
    const undone = stand.every(isUndone)
    back = undone
    if (!undone && !stand.every((one) => isLeft(one) || isUndone(one)))
      return { answer, state: 'changed' as const, steps: null }

    // Those that are undone already, when the last time ended in the middle, stay as they are.
    const steps: Step[] = []
    for (const one of undone ? stand : stand.filter((each) => !isUndone(each))) {
      const { file, row, now } = one
      if (now.text === undefined)
        return unknown(`${called(file.path)} has characters that Score can’t write back exactly.`)
      const to = (undone ? textAfter : textBefore)(file.diffs, now.text)
      // Bringing back ends at what the run left, or nowhere.
      const wrong = undone && (to === undefined || etagOfText(to) !== row.left_etag)
      if (to === undefined || wrong)
        return unknown(`Score doesn’t know what was in ${called(file.path)} before.`)
      if (to !== now.text) steps.push({ path: file.path, now, to })
    }
    if (steps.length === 0) return unknown('the files are the same as before.')
    const state = undone ? ('undone' as const) : ('stands' as const)
    return { answer, state, steps, folder: folder.files, ref: folder.ref, runId }
  }

  return {
    async of(messageId) {
      const found = await read(messageId)
      return found && found.answer(found.state)
    },

    async turn(messageId, to) {
      const first = await read(messageId)
      if (!first) throw new HttpError(404, 'not_found', 'Couldn’t find these changes any more.')
      // Two windows, or two messages about one folder.
      return withKeyedLock(`run-changes:${first.folder?.key ?? messageId}`, async () => {
        const found = await read(messageId)
        if (found?.state === to) return found.answer(to)
        if (!found?.steps) throw new HttpError(409, 'conflict', CHANGED)
        const { steps, folder, ref, runId } = found
        if (to === 'undone') {
          // Noted first: whatever stops in between, each file is known as undone or as it was.
          const at = new Date().toISOString()
          db.tx((sqlite) => {
            const one = sqlite.prepare(
              'UPDATE run_files SET undone_etag = ?, undone_at = ? WHERE run_id = ? AND path = ?',
            )
            for (const step of steps) one.run(etagOfText(step.to), at, runId, step.path)
          })
        }
        const made = steps.filter(({ now, to: text }) => now.text === null && text !== null)
        const programs =
          made.length === 0
            ? new Set<string>()
            : await deps
                .executable(
                  { ref, root: folder.root, key: folder.key },
                  made.map(({ path }) => path),
                )
                // Without it the file comes back all the same.
                .catch(() => new Set<string>())
        const done: Step[] = []
        try {
          for (const step of steps) {
            await put(folder.workspace, step.path, step.now.etag, step.to, programs.has(step.path))
            done.push(step)
          }
        } catch (error) {
          for (const { path, now, to: made } of done)
            await put(folder.workspace, path, etagOfText(made), now.text ?? null).catch(onError)
          if (error instanceof WorkspaceError) throw new HttpError(409, 'conflict', CHANGED)
          throw error
        } finally {
          if (done.length > 0) changed.tell(folder.key)
        }
        const after = await read(messageId)
        return (after ?? found).answer(after?.state ?? to)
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

const etagOfText = (text: Text): string | null => (text === null ? null : etagOf(Buffer.from(text)))

/** Only while the file is what `etag` says; null: while there is none. */
async function put(
  workspace: Workspace,
  path: string,
  etag: string | null,
  text: Text,
  executable = false,
) {
  if (text !== null) await workspace.write(path, text, etag, { folders: true, executable })
  else if (etag !== null) await workspace.remove(path, false, etag)
}
