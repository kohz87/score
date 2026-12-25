import type { StreamEvent } from '@score/contract'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useLayoutEffect, useSyncExternalStore } from 'react'
import { ApiError } from '../../data/api.ts'
import { workspaceFailure } from '../../data/folder-files.ts'
import { newId } from '../../data/ids.ts'
import { useStream } from '../../data/query-client.ts'
import {
  readAllComments,
  readAuthor,
  readDiff,
  readDiscarded,
  readReviews,
} from './code-git-api.ts'
import {
  readComments,
  readFolderAgents,
  readFolders,
  readGit,
  readNames,
  readPresence,
  searchFiles,
  tabsApi,
  type SearchWords,
} from './code-api.ts'
import { partsOfKey, type FolderKey } from './tabs-model.ts'
import { createTabsSession, type TabsSession } from './tabs-session.ts'
import { tabStorage } from './tabs-store.ts'

// What the page of Code reads, and when it reads it again (RT.U4-7). The events say only that something changed.

export const FOLDERS = ['code', 'folders'] as const
export const inFolder = (ref: string, ...what: readonly string[]) =>
  ['code', 'in', ref, ...what] as const

export const useFolders = () =>
  useQuery({
    ...{ queryKey: FOLDERS, queryFn: ({ signal }) => readFolders(signal) },
    ...{ refetchOnWindowFocus: true, retry: false },
  })

/** Branch, changes and history. Each read starts a box, so it is read when something changed, not by the clock. */
export const useGit = (key: FolderKey, on: boolean) => {
  const { ref, root } = partsOfKey(key)
  return useQuery({
    queryKey: inFolder(ref, 'git', root),
    queryFn: ({ signal }) => readGit(key, signal),
    ...{ enabled: on, retry: false },
  })
}

/** An agent is shown for two minutes after its last change, and nothing tells the end of that. */
const PRESENCE_EVERY_MS = 15_000
export const usePresence = (ref: string, on: boolean) =>
  useQuery({
    queryKey: inFolder(ref, 'presence'),
    queryFn: ({ signal }) => readPresence(ref, signal),
    ...{
      enabled: on,
      refetchInterval: PRESENCE_EVERY_MS,
      refetchOnWindowFocus: true,
      retry: false,
    },
  })

/** Whom one can ask in this folder, and what they may do there: the server decides. */
export const useFolderAgents = (ref: string, on: boolean) =>
  useQuery({
    queryKey: inFolder(ref, 'agents'),
    queryFn: ({ signal }) => readFolderAgents(ref, signal),
    ...{ enabled: on, refetchOnWindowFocus: true, retry: false },
  })

/** Under the tree, so that it is read anew with it. */
export const useNames = (key: FolderKey) => {
  const { ref, root } = partsOfKey(key)
  return useQuery({
    queryKey: inFolder(ref, 'tree', root, '', 'names'),
    queryFn: ({ signal }) => readNames(key, signal),
    ...{ retry: false },
  })
}
/**
 * Words in all files. Another question, or leaving, ends the one before it on the server too. It isn't asked again by itself:
 * an agent at work would have the list move under the reader.
 */
export const useSearch = (key: FolderKey, words: SearchWords) => {
  const { ref, root } = partsOfKey(key)
  const { text, matchCase, wholeWord } = words
  return useQuery({
    queryKey: inFolder(ref, 'search', root, `${matchCase} ${wholeWord}`, text),
    queryFn: ({ signal }) => searchFiles(key, words, signal),
    ...{ enabled: text !== '', retry: false, refetchOnWindowFocus: false, gcTime: 60_000 },
  })
}

export const useComments = (ref: string, path: string, on: boolean) =>
  useQuery({
    queryKey: inFolder(ref, 'comments', path),
    queryFn: ({ signal }) => readComments(ref, path, signal),
    ...{ enabled: on, refetchOnWindowFocus: true, retry: false },
  })

/** Under the state of Git too: another browser may have discarded something. */
export const useDiscarded = (key: FolderKey) => {
  const { ref, root } = partsOfKey(key)
  return useQuery({
    queryKey: inFolder(ref, 'git', root, 'discarded'),
    queryFn: ({ signal }) => readDiscarded(key, signal),
    ...{ retry: false },
  })
}

/** Under the state of Git, so that it is read anew with it. */
export const useDiff = (key: FolderKey, path: string, staged: boolean) => {
  const { ref, root } = partsOfKey(key)
  return useQuery({
    queryKey: inFolder(ref, 'git', root, 'diff', staged ? 'staged' : 'folder', path),
    queryFn: ({ signal }) => readDiff(key, path, staged, signal),
    ...{ retry: false },
  })
}

export const useReviews = (ref: string) =>
  useQuery({
    queryKey: inFolder(ref, 'reviews'),
    queryFn: ({ signal }) => readReviews(ref, signal),
    ...{ refetchOnWindowFocus: true, retry: false },
  })
export const useAllComments = (ref: string, on: boolean) =>
  useQuery({
    queryKey: inFolder(ref, 'comments', '', 'all'),
    queryFn: ({ signal }) => readAllComments(ref, signal),
    ...{ enabled: on, refetchOnWindowFocus: true, retry: false },
  })

/** Whose name stands on commits: one value, shown in Code and in Settings. */
export const AUTHOR = ['code', 'author'] as const
export const useAuthor = () =>
  useQuery({ queryKey: AUTHOR, queryFn: ({ signal }) => readAuthor(signal), retry: false })

const sessions = new WeakMap<QueryClient, TabsSession>()
/** One for the window: it is still there when the page comes back. */
function sessionOf(client: QueryClient): TabsSession {
  const known = sessions.get(client)
  if (known) return known
  const session = createTabsSession({
    ...{ api: tabsApi, storage: tabStorage(), newId },
    sentence(error) {
      // The ref leads to another folder by now: the page has to show that one.
      if (error instanceof ApiError && error.code === 'workspace_changed')
        void client.invalidateQueries({ queryKey: FOLDERS })
      return workspaceFailure(error, 'save this file')
    },
    later(run, ms) {
      // Not through `window`: a later wait may begin when a test has taken its window away.
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    },
  })
  window.addEventListener('beforeunload', (event) => {
    if (session.leaving()) event.preventDefault()
  })
  // A phone doesn't say `beforeunload`.
  window.addEventListener('pagehide', () => void session.leaving())
  sessions.set(client, session)
  return session
}

export function useTabs() {
  const session = sessionOf(useQueryClient())
  return { session, ...useSyncExternalStore(session.subscribe, session.getSnapshot) }
}

/** Reads again what an event says has changed, and everything after a time without a connection. */
export function useCodeEvents(key: FolderKey | null) {
  const stream = useStream()
  const client = useQueryClient()
  const session = sessionOf(client)
  // Gone with the page itself: an ordinary effect ends a moment after the next page is there, and then this one still reads.
  useLayoutEffect(() => {
    if (key === null) return
    const { ref } = partsOfKey(key)
    const anew = (...what: readonly string[]) =>
      void client.invalidateQueries({ queryKey: inFolder(ref, ...what) })
    const all = () => {
      anew()
      session.lookAgain(key)
    }
    const files = () => {
      for (const what of ['tree', 'git', 'presence', 'comments', 'reviews']) anew(what)
      session.lookAgain(key)
    }
    const told = (event: StreamEvent) => {
      if (event.type === 'code.folder.changed' && event.data.folder === ref) files()
      if (event.type === 'line-comment.upserted' && event.data.folder === ref) anew('comments')
    }
    const looked = () => session.lookAgain(key)
    const ends = [
      stream.subscribe(told),
      stream.onControl(({ first }) => {
        if (!first) all()
      }),
    ]
    window.addEventListener('focus', looked)
    return () => {
      window.removeEventListener('focus', looked)
      ends.forEach((end) => end())
    }
  }, [client, key, session, stream])
}
