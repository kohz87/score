import type {
  CodeAuthor,
  GitCommitRequest,
  GitCommitted,
  GitDiff,
  GitDiscarded,
  GitDiscardedList,
  GitFilesRequest,
  GitState,
  GitSwitchRequest,
} from '@score/contract'
import { HttpError } from '../../errors.ts'
import type { Sandbox } from '../../runtimes/score/tools/sandbox.ts'
import { assertAllowedSegments, WorkspaceError } from '../../workspace/policy.ts'
import type { CodeChanged } from '../changed.ts'
import { gitHooks } from '../folders.ts'
import { createOwnPrograms } from './own-programs.ts'
import { diffText, nameOf, stateOf } from './git-parse.ts'
import type { GitRows } from './git-rows.ts'
import { createGitAsk, inTurn, type GitDone, type GitFolder } from './git-run.ts'
import { refusalOf } from './refusals.ts'
import { isBranch } from './refs.ts'
import type { UndoStore } from './undo-store.ts'

// Git in Code (RT.U4-4): what a person can ask of a folder that agents write. All of it runs in the box. A write says what the
// person saw, and the box compares it in the same start, just before it acts.

export interface CodeGit {
  state(folder: GitFolder): Promise<GitState>
  diff(folder: GitFolder, path: string, staged: boolean): Promise<GitDiff>
  stage(folder: GitFolder, request: GitFilesRequest): Promise<GitState>
  unstage(folder: GitFolder, request: GitFilesRequest): Promise<GitState>
  commit(folder: GitFolder, request: GitCommitRequest, author: CodeAuthor): Promise<GitCommitted>
  switch(folder: GitFolder, request: GitSwitchRequest): Promise<GitState>
  /** Back to the last commit, staged or not. A copy is on Score's disk before anything is touched. */
  discard(folder: GitFolder, request: GitFilesRequest): Promise<GitDiscarded>
  undo(folder: GitFolder, id: string): Promise<GitState>
  /** What can still be had back, whichever browser took it away. */
  discarded(folder: GitFolder): Promise<GitDiscardedList['discarded']>
  /** Of these files those that Git knows as programs. */
  executable(folder: GitFolder, paths: readonly string[]): Promise<ReadonlySet<string>>
}

export interface CodeGitDeps {
  sandbox: Pick<Sandbox, 'run'>
  rows: GitRows
  undo: UndoStore
  changed: Pick<CodeChanged, 'tell'>
  sleep(ms: number): Promise<unknown>
}

/** The names Score never opens for anybody (`workspace/policy.ts`). */
function checkNames(names: readonly string[]): void {
  try {
    for (const name of names) assertAllowedSegments(name.split('/'), 'mutate')
  } catch (error) {
    if (error instanceof WorkspaceError)
      throw new HttpError(
        error.status,
        error.code,
        'Score doesn’t open files that may hold a key, so it can’t show or discard this one.',
      )
    throw error
  }
}

export function createCodeGit(deps: CodeGitDeps): CodeGit {
  const { undo, changed } = deps
  const ask = createGitAsk(deps)
  const programs = createOwnPrograms(ask)
  /** Reads that wait for their turn: whoever asks meanwhile gets the same answer. */
  const waiting = new Map<string, Promise<GitState>>()

  async function stateIn(folder: GitFolder, { state }: GitDone): Promise<GitState> {
    // It was done, and only the look afterwards failed.
    const raw = state ?? (await ask(folder, { act: 'state' })).state
    if (!raw) throw refusalOf('failed', '', 'state')
    return stateOf(raw, await gitHooks(folder.root))
  }
  /** One write, and the state after it. */
  const act = <T>(folder: GitFolder, work: () => Promise<T>) =>
    programs.saying(folder, () =>
      inTurn(folder, async () => {
        try {
          return await work()
        } finally {
          // Also when it was refused: then the page shows something old, or perhaps a part was done.
          changed.tell(folder.key)
        }
      }),
    )

  return {
    state(folder) {
      const there = waiting.get(folder.key)
      if (there) return there
      const mine = programs.saying(folder, () =>
        inTurn(folder, () => {
          waiting.delete(folder.key)
          return ask(folder, { act: 'state' }).then((done) => stateIn(folder, done))
        }),
      )
      waiting.set(folder.key, mine)
      return mine
    },
    diff: (folder, path, staged) =>
      inTurn(folder, async () => {
        checkNames([path])
        const { diff } = await ask(folder, { act: 'diff', path, staged })
        if (!diff) throw refusalOf('failed', '', 'diff')
        if (diff.from !== null) checkNames([nameOf(diff.from) ?? ''])
        return diff.kind === 'text'
          ? { kind: 'text', path, staged, diff: diffText(diff.text ?? '') }
          : { kind: diff.kind, path, staged }
      }),
    stage: (folder, { head, files }) =>
      act(folder, async () => stateIn(folder, await ask(folder, { act: 'stage', head, files }))),
    unstage: (folder, { head, files }) =>
      act(folder, async () => stateIn(folder, await ask(folder, { act: 'unstage', head, files }))),
    commit: (folder, { head, files, message }, author) =>
      act(folder, async () => {
        const text = `${message
          .replace(/\r\n?/g, '\n')
          .replace(/^\s*\n/, '')
          .trimEnd()}\n`
        const body = Buffer.from(text)
        const done = await ask(folder, { act: 'commit', head, files, author, body })
        if (done.id === undefined) throw refusalOf('failed', '', 'commit')
        return { id: done.id, git: await stateIn(folder, done) }
      }),
    switch: (folder, { head, branch, create }) =>
      act(folder, async () => {
        if (!isBranch(branch))
          throw new HttpError(400, 'bad_request', 'Git doesn’t take this name for a branch.')
        return stateIn(folder, await ask(folder, { act: 'switch', head, branch, create }))
      }),
    discard: (folder, { head, files }) =>
      act(folder, async () => {
        checkNames(files.map(({ path }) => path))
        const { copy, names } = await ask(folder, { act: 'copy', head, files })
        if (copy === undefined || !names) throw refusalOf('failed', '', 'copy')
        checkNames(names.map((name) => nameOf(name) ?? ''))
        const kept = await undo.keep(
          folder.key,
          copy,
          files.map(({ path }) => path),
        )
        try {
          const body = Buffer.from(copy)
          const done = await ask(folder, { act: 'discard', head, files, body })
          return { git: await stateIn(folder, done), undo: kept }
        } catch (error) {
          if (!(error instanceof HttpError)) throw error
          if (error.code !== 'git_unclear') {
            // Nothing was taken away, so there is nothing to have back.
            await undo.used(folder.key, kept.id)
            throw error
          }
          // Part of it may be gone from the folder: the person gets the state as it is, and the way back.
          return { git: await stateIn(folder, { outcome: 'done' }), undo: kept }
        }
      }),
    undo: (folder, id) =>
      act(folder, async () => {
        const body = await undo.read(folder.key, id)
        if (body === null)
          throw new HttpError(404, 'not_found', 'Score doesn’t have these changes any more.')
        const done = await ask(folder, { act: 'undo', body })
        // Only once it is back: until then every browser offers it.
        await undo.used(folder.key, id)
        return stateIn(folder, done)
      }),
    discarded: ({ key }) => undo.list(key),
    executable: (folder, paths) =>
      inTurn(folder, async () => {
        const { executable } = await ask(folder, { act: 'executable', paths })
        return new Set(executable)
      }),
  }
}
