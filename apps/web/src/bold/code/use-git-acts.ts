import type { GitChange, GitState } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { putAsk } from './asks-queries.ts'
import {
  askRemote,
  commitFiles,
  discardFiles,
  stageFiles,
  switchBranch,
  undoDiscard,
} from './code-git-api.ts'
import { FOLDERS, inFolder } from './code-queries.ts'
import { sentenceOf } from './code-words.ts'
import { discardedIn, keepDiscarded, type Discarded } from './discarded.ts'
import { seenOf, whatChanged, type Difference } from './git-model.ts'
import { partsOfKey, type FolderKey } from './tabs-model.ts'

/** What went wrong, or what was done, with what is different since the person looked. */
export interface GitNews {
  text: string
  bad: boolean
  changed: Difference | null
}
type GitAct = 'switch' | 'commit' | 'discard' | 'undo' | 'push' | 'pull'

/**
 * What the person does with Git in one folder. Every act sends the commit and the file versions of the state that was on the
 * screen when it was pressed, so the server does it to exactly those or answers 409; then the panel is read anew.
 */
export function useGitActs(folder: FolderKey) {
  const { ref, root } = partsOfKey(folder)
  const client = useQueryClient()
  const key = inFolder(ref, 'git', root)
  const [busy, setBusy] = useState<GitAct | null>(null)
  const [news, setNews] = useState<GitNews | null>(null)
  /** Ticks on their way, by path: what the box shows meanwhile. */
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [discarded, setDiscarded] = useState(() => discardedIn(root))
  const line = useRef<Promise<unknown>>(Promise.resolve())
  const sent = useRef(new Map<string, string>())

  const now = () => client.getQueryData<GitState>(key)
  async function put(state: GitState) {
    // One that was read before this was done would bring the old state back.
    await client.cancelQueries({ queryKey: key, exact: true })
    client.setQueryData(key, state)
  }
  /** The same request, when its answer got lost, keeps its id until there is one. */
  async function once<T>(what: unknown, send: (id: string) => Promise<T>): Promise<T> {
    const words = JSON.stringify(what)
    const id = sent.current.get(words) ?? newId()
    sent.current.set(words, id)
    try {
      const answer = await send(id)
      sent.current.delete(words)
      return answer
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400) sent.current.delete(words)
      throw error
    }
  }
  async function wrong(error: unknown, before: GitState | undefined, otherwise: string) {
    const answered = error instanceof ApiError && error.status >= 400
    // `git_unclear` and `git_failed` are 502 with a sentence of their own.
    const own = error instanceof ApiError && error.code.startsWith('git_')
    const text = own ? error.message : sentenceOf(error, otherwise)
    if (error instanceof ApiError && error.code === 'workspace_changed')
      void client.invalidateQueries({ queryKey: FOLDERS })
    setNews({ text, bad: true, changed: null })
    await client.invalidateQueries({ queryKey: key, exact: true })
    const after = now()
    if (answered && before && after)
      setNews({ text, bad: true, changed: whatChanged(before, after) })
  }
  async function act<T>(
    name: GitAct,
    what: unknown,
    send: (id: string) => Promise<T>,
    otherwise: string,
  ): Promise<T | null> {
    if (busy !== null) return null
    setBusy(name)
    setNews(null)
    const before = now()
    try {
      return await once([name, what], send)
    } catch (error) {
      await wrong(error, before, otherwise)
      return null
    } finally {
      setBusy(null)
    }
  }
  const said = (text: string) => setNews({ text, bad: false, changed: null })

  return {
    busy,
    news,
    ticks,
    discarded,
    waits: busy !== null || ticks.size > 0,
    say: (text: string) => setNews({ text, bad: true, changed: null }),
    forget: () => setNews(null),

    /** One after the other. Each names the file and the version that stood beside the box when it was pressed. */
    tick(change: GitChange, on: boolean, head: string | null) {
      if (ticks.has(change.path)) return
      setTicks((all) => new Map(all).set(change.path, on))
      if (ticks.size === 0) setNews(null)
      line.current = line.current.then(async () => {
        const before = now()
        const body = { head, files: [seenOf(change)] }
        try {
          await put(await once(['tick', on, body], (id) => stageFiles(folder, on, body, id)))
        } catch (error) {
          await wrong(error, before, 'That didn’t arrive. Try again.')
        }
        setTicks((all) => new Map([...all].filter(([path]) => path !== change.path)))
      })
    },
    async switchTo(branch: string, create: boolean, head: string | null): Promise<boolean> {
      const body = { head, branch, create }
      const state = await act(
        'switch',
        body,
        (id) => switchBranch(folder, body, id),
        'The branch wasn’t switched. Try again.',
      )
      if (state) await put(state)
      return state !== null
    },
    async discard(change: GitChange, head: string | null): Promise<void> {
      const body = { head, files: [seenOf(change)] }
      const done = await act(
        'discard',
        body,
        (id) => discardFiles(folder, body, id),
        'Score didn’t hear back. Look at the file, then try again.',
      )
      if (!done) return
      const one: Discarded = { ...done.undo, path: change.path }
      setDiscarded((list) => keepDiscarded(root, [one, ...list]))
      await put(done.git)
    },
    async undo(one: Discarded): Promise<void> {
      const state = await act(
        'undo',
        one.id,
        (id) => undoDiscard(folder, one.id, id),
        'The changes weren’t brought back. Try again.',
      )
      if (!state) return
      setDiscarded((list) => keepDiscarded(root, list.filter(({ id }) => id !== one.id))) // prettier-ignore
      await put(state)
    },
    dropUndo: (one: Discarded) =>
      setDiscarded((list) => keepDiscarded(root, list.filter(({ id }) => id !== one.id))), // prettier-ignore
    async commit(files: readonly GitChange[], message: string, head: string | null) {
      const body = { head, files: files.map(seenOf), message }
      const done = await act(
        'commit',
        body,
        (id) => commitFiles(folder, body, id),
        'Score didn’t hear back. Look at the history before you commit again.',
      )
      if (!done) return false
      await put(done.git)
      said(`Committed ${files.length === 1 ? '1 file' : `${files.length} files`}.`)
      return true
    },
    /** Makes the question; answers with its id. */
    async ask(way: 'push' | 'pull', branch: string, head: string | null): Promise<string | null> {
      const body = { head, branch }
      const ask = await act(
        way,
        body,
        (id) => askRemote(folder, way, body, id),
        'The question wasn’t made, so nothing was done. Try again.',
      )
      if (ask) await putAsk(client, ask)
      return ask?.id ?? null
    },
  }
}
export type GitActs = ReturnType<typeof useGitActs>
