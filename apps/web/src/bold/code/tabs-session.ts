import { conflictOf } from '../../data/folder-files.ts'
import {
  canSave,
  closed,
  fileOf,
  isUnder,
  keptMine,
  loaded,
  noted,
  opened,
  removed,
  renamed,
  saveDone,
  saveFailed,
  saveRefused,
  saveStarted,
  tabsOf,
  tookTheirs,
  typed,
  type FolderKey,
  type Latest,
  type OnDisk,
  type OpenFile,
  type TabsModel,
} from './tabs-model.ts'
import { keepTabs, readTabs, type TabStorage } from './tabs-store.ts'

// Reads and saves the files of the tabs (RT.U4-7). It lives as long as the window, not as the page, so a text typed in Code is
// there again after a look at a chat. Everything it touches is handed in, so that its tests decide what is answered when.

export interface TabsApi {
  read(key: FolderKey, path: string): Promise<Latest>
  /** Answers with the new etag. */
  write(
    key: FolderKey,
    path: string,
    file: { text: string; eol: OpenFile['eol']; etag: string | null },
  ): Promise<string>
}
export interface TabsDeps {
  api: TabsApi
  storage: TabStorage | null
  newId(): string
  /** One sentence for a save that failed. */
  sentence(error: unknown): string
  later(run: () => void, ms: number): () => void
}
export interface TabsState {
  model: TabsModel
  /** Why a file couldn't be read, by `troubleKey`. */
  troubles: ReadonlyMap<string, unknown>
}
/** Typing isn't written to the storage at every key. */
export const KEEP_AFTER_MS = 250
export const troubleKey = (key: FolderKey, path: string) => `${key}\n${path}`

export type TabsSession = ReturnType<typeof createTabsSession>

export function createTabsSession({ api, storage, newId, sentence, later }: TabsDeps) {
  let state: TabsState = { model: readTabs(storage), troubles: new Map() }
  const listeners = new Set<() => void>()
  /** Reads under way; true: something happened meanwhile, so once more. */
  const reading = new Map<string, boolean>()
  /** Saves under way during which the person pressed Save again. */
  const pressedAgain = new Set<string>()
  let waiting: (() => void) | undefined
  let allKept = true

  function put(model: TabsModel, troubles = state.troubles) {
    if (model === state.model && troubles === state.troubles) return
    const changed = model !== state.model
    state = { model, troubles }
    if (changed) waiting ??= later(keepNow, KEEP_AFTER_MS)
    listeners.forEach((listener) => listener())
  }
  function keepNow() {
    waiting?.()
    waiting = undefined
    allKept = keepTabs(storage, state.model)
  }
  function trouble(name: string, error: unknown) {
    if (error === undefined && !state.troubles.has(name)) return
    const troubles = new Map(state.troubles)
    if (error === undefined) troubles.delete(name)
    else troubles.set(name, error)
    put(state.model, troubles)
  }

  /** Reads what the disk has now, one read at a time for each file: an older answer never comes after a newer one. */
  async function look(key: FolderKey, path: string): Promise<void> {
    const name = troubleKey(key, path)
    if (reading.has(name)) {
      reading.set(name, true)
      return
    }
    reading.set(name, false)
    let again = false
    try {
      const file = fileOf(state.model, key, path)
      if (!file || file.saving) return
      const latest = await api.read(key, path)
      put(loaded(state.model, key, path, latest, file.turn))
      trouble(name, undefined)
      const now = fileOf(state.model, key, path)
      again = now !== undefined && now.turn !== file.turn
    } catch (error) {
      if (fileOf(state.model, key, path)) trouble(name, error)
    } finally {
      again ||= reading.get(name) === true
      reading.delete(name)
    }
    if (again) return look(key, path)
  }

  /** The file may have another name by the time its save is answered. */
  const nameOfSave = (key: FolderKey, id: string) =>
    tabsOf(state.model, key).open.find((one) => one.saving?.id === id)?.path

  async function save(key: FolderKey, path: string, over = false): Promise<void> {
    const file = fileOf(state.model, key, path)
    if (file?.saving && file.text !== file.saving.text) pressedAgain.add(file.saving.id)
    if (!file || !canSave(file)) return
    const id = newId()
    put(saveStarted(state.model, key, path, id))
    const { eol } = file
    try {
      const etag = await api.write(key, path, {
        ...{ text: file.text!, eol, etag: file.base?.etag ?? null },
      })
      const now = nameOfSave(key, id)
      put(saveDone(state.model, key, id, etag))
      if (pressedAgain.has(id) && now !== undefined) return await save(key, now)
    } catch (error) {
      const conflict = conflictOf(error)
      if (!conflict) put(saveFailed(state.model, key, id, sentence(error)))
      else {
        const disk = await diskNow(key, path, conflict.etag, eol)
        const named = nameOfSave(key, id)
        put(saveRefused(state.model, key, id, disk))
        // The person said "Keep mine" to something without a text, whose etag only this refusal tells.
        if (over && named !== undefined && disk.text === null && disk.etag !== null) {
          put(keptMine(state.model, key, named))
          return save(key, named)
        }
      }
    } finally {
      pressedAgain.delete(id)
    }
    // Not `path`: the file may have another name by now.
    for (const one of tabsOf(state.model, key).open) if (one.path === path) void look(key, path)
  }

  async function diskNow(
    key: FolderKey,
    path: string,
    etag: string | null,
    eol: OnDisk['eol'],
  ): Promise<OnDisk> {
    const latest = await api.read(key, path).catch(() => null)
    if (latest?.kind === 'text') {
      const { text, etag: now, eol: ends } = latest
      return { text, etag: now, gone: false, eol: ends }
    }
    if (latest?.kind === 'gone') return { text: null, etag: null, gone: true, eol }
    return { text: null, etag, gone: etag === null, eol }
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** Opens or shows it, and reads it anew: it may have changed since it was looked at last. */
    open(key: FolderKey, path: string) {
      put(opened(state.model, key, path))
      void look(key, path)
    },
    close: (key: FolderKey, path: string) => put(closed(state.model, key, path)),
    /** The person deleted this file or folder. */
    remove: (key: FolderKey, path: string) => put(removed(state.model, key, path)),
    rename(key: FolderKey, from: string, to: string) {
      put(renamed(state.model, key, from, to))
      for (const { path } of tabsOf(state.model, key).open)
        if (isUnder(path, to) || isUnder(path, from)) void look(key, path)
    },
    type: (key: FolderKey, path: string, text: string) => put(typed(state.model, key, path, text)),
    note: (key: FolderKey, path: string, note: OpenFile['note']) =>
      put(noted(state.model, key, path, note)),
    save: (key: FolderKey, path: string) => save(key, path),
    /** Over the version the person has seen; one that came after it is asked about again. */
    keepMine(key: FolderKey, path: string) {
      const disk = fileOf(state.model, key, path)?.disk
      put(keptMine(state.model, key, path))
      return save(key, path, disk?.gone === false && disk.etag === null)
    },
    takeTheirs: (key: FolderKey, path: string) => put(tookTheirs(state.model, key, path)),
    /** The folder may have changed: every open file, so that no tab shows a text that is past. */
    lookAgain(key: FolderKey) {
      for (const { path } of tabsOf(state.model, key).open) void look(key, path)
    },
    look: (key: FolderKey, path: string) => void look(key, path),
    /** The window goes. True: something would be lost, so the browser asks. */
    leaving(): boolean {
      keepNow()
      return !allKept
    },
  }
}
