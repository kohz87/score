import type { GitChange, GitState } from '@score/contract'
import { fileOf, type FolderKey, type Latest } from './tabs-model.ts'
import type { TabsSession } from './tabs-session.ts'
import { nameOf, written } from './code-words.ts'
import { seenOf } from './git-model.ts'

// "Save and commit" (RT.U4-11). An agent may write the same files between any two steps, and nothing may be committed that the
// person didn't see. So the file is read once more after Git looked at it: Git stages only the version it looked at, and that
// one has the person's text.

export interface SaveDeps {
  session: Pick<TabsSession, 'save' | 'getSnapshot'>
  read(path: string): Promise<Latest>
  state(): Promise<GitState>
  stage(head: string | null, files: ReturnType<typeof seenOf>[]): Promise<GitState>
}
export type Ready = { files: GitChange[]; head: string | null } | { problem: string }

const AGAIN = 'Something here was changed since you looked, so nothing was committed. Look again.'
const called = (path: string) => `“${written(nameOf(path))}”`

/** Saves and stages the files of `paths`. Answers with what to commit: these as they are now, and the others as they were seen. */
export async function saveAndStage(
  { session, read, state, stage }: SaveDeps,
  folder: FolderKey,
  seen: { files: readonly GitChange[]; head: string | null },
  paths: readonly string[],
): Promise<Ready> {
  const file = (path: string) => fileOf(session.getSnapshot().model, folder, path)
  const etags = new Map<string, string>()
  for (const path of paths) {
    const text = file(path)?.text
    await session.save(folder, path)
    const now = file(path)
    if (now?.disk)
      return { problem: `${called(path)} was changed on the disk too. Choose a version in its tab first.` } // prettier-ignore
    if (!now?.base?.etag || now.base.text !== text)
      return { problem: `${called(path)} wasn’t saved, so nothing was committed. ${now?.problem ?? 'Try again.'}` } // prettier-ignore
    etags.set(path, now.base.etag)
  }
  const isMine = async (path: string) => {
    const latest = await read(path)
    return latest.kind === 'text' && latest.etag === etags.get(path)
  }
  const allMine = async () => (await Promise.all(paths.map(isMine))).every(Boolean)

  const before = await state()
  const saved = before.changes.filter(({ path }) => paths.includes(path))
  if (before.head !== seen.head || !(await allMine())) return { problem: AGAIN }
  const toStage = saved.filter(({ unstaged }) => unstaged)
  const after = toStage.length === 0 ? before : await stage(seen.head, toStage.map(seenOf))
  const mine = after.changes.filter(({ path }) => paths.includes(path))
  if (mine.some(({ staged, unstaged }) => !staged || unstaged) || !(await allMine()))
    return { problem: AGAIN }
  // One that is as in the last commit again isn't in the list any more.
  const files = [...seen.files.filter(({ path }) => !paths.includes(path)), ...mine]
  if (files.length === 0)
    return { problem: 'It is saved, and now the same as the last commit, so there is nothing to commit.' } // prettier-ignore
  return { files, head: seen.head }
}
