import type { Fixed } from '../../data/folder-files.ts'

// The open files of Code (RT.U4-7) and what was typed in them, for every folder at once. Pure: what is read and sent is
// tabs-session.ts's. One rule stands over all of it: a typed text is saved, or it is in here, or the person gave it up.

/** One folder as the page showed it: its ref and its real path. A ref that leads elsewhere by now is another folder. */
export type FolderKey = string
export const folderKeyOf = (ref: string, root: string): FolderKey => `${ref}\n${root}`
export const partsOfKey = (key: FolderKey): { ref: string; root: string } => {
  const at = key.indexOf('\n')
  return { ref: key.slice(0, at), root: key.slice(at + 1) }
}

/** What is on the disk instead of what the tab began with. */
export interface OnDisk {
  /** Null: not known, or it isn't there. */
  etag: string | null
  /** Null: it is no text now, or it couldn't be read. */
  text: string | null
  gone: boolean
  eol: Eol
}
export type Eol = '\n' | '\r\n'

export interface OpenFile {
  path: string
  /** On the screen; null until it is read, and for what isn't text. */
  text: string | null
  /** What the text was typed on. `etag` null: no file yet. `text` null: not known, so anything counts as a change. */
  base: { text: string | null; etag: string | null } | null
  /** Another version than the base, while there is something to lose: the person chooses. */
  disk: OnDisk | null
  saving: { id: string; text: string } | null
  /** The text of a save that wasn't answered: it may be on the disk all the same. */
  sent: string | null
  /** Why the last save failed. */
  problem: string | null
  /** No text. `version` tells a picture that was changed. */
  other: { reason: 'binary' | 'too_large'; size: number; version?: string } | null
  /** The comment being written. `line` is where it goes. */
  note: { line: number; text: string } | null
  eol: Eol
  /** It can only be read, and why. */
  fixed: Fixed | null
  /** Goes up when a save starts or ends: a read that began before says nothing about now. */
  turn: number
}
export interface FolderTabs {
  open: readonly OpenFile[]
  current: string | null
}
export type TabsModel = Readonly<Record<FolderKey, FolderTabs>>

export type Latest =
  | { kind: 'text'; text: string; etag: string; eol: Eol; fixed?: Fixed | null }
  | { kind: 'other'; reason: 'binary' | 'too_large'; size: number; version?: string }
  | { kind: 'gone' }

const NONE: FolderTabs = { open: [], current: null }
const fresh = (path: string): OpenFile => ({
  ...{ path, text: null, base: null, disk: null, saving: null, sent: null, problem: null },
  ...{ other: null, note: null, eol: '\n', fixed: null, turn: 0 },
})

export const tabsOf = (model: TabsModel, key: FolderKey): FolderTabs => model[key] ?? NONE
export const fileOf = (model: TabsModel, key: FolderKey, path: string): OpenFile | undefined =>
  tabsOf(model, key).open.find((file) => file.path === path)

/** Its text is nowhere but here: typed on, or the file is gone from the disk. */
export const isUnsaved = (file: OpenFile): boolean =>
  file.text !== null && (file.disk?.gone === true || file.text !== file.base?.text)
/** Closing it would lose something. */
export const holdsWork = (file: OpenFile): boolean =>
  isUnsaved(file) || (file.note?.text.trim() ?? '') !== ''
/** A save can go out: there is something to save, and nothing to choose first. */
export const canSave = (file: OpenFile): boolean =>
  isUnsaved(file) && file.saving === null && file.disk === null && file.fixed === null

export const isUnder = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(`${folder}/`)
export const workUnder = (model: TabsModel, key: FolderKey, path: string): OpenFile[] =>
  tabsOf(model, key).open.filter((file) => isUnder(file.path, path) && holdsWork(file))

const put = (model: TabsModel, key: FolderKey, tabs: FolderTabs): TabsModel => ({
  ...model,
  [key]: tabs,
})
function edit(
  model: TabsModel,
  key: FolderKey,
  which: (file: OpenFile) => boolean,
  change: (file: OpenFile) => OpenFile,
): TabsModel {
  const tabs = tabsOf(model, key)
  const open = tabs.open.map((file) => (which(file) ? change(file) : file))
  return open.every((file, at) => file === tabs.open[at])
    ? model
    : put(model, key, { ...tabs, open })
}
const at = (path: string) => (file: OpenFile) => file.path === path

export function opened(model: TabsModel, key: FolderKey, path: string): TabsModel {
  const tabs = tabsOf(model, key)
  if (tabs.open.some(at(path)))
    return tabs.current === path ? model : put(model, key, { ...tabs, current: path })
  return put(model, key, { open: [...tabs.open, fresh(path)], current: path })
}

/** The person closes it; what it held is given up, and the page has asked before. */
export function closed(model: TabsModel, key: FolderKey, path: string): TabsModel {
  return without(model, key, at(path))
}
/** The person deleted this file or folder. */
export function removed(model: TabsModel, key: FolderKey, path: string): TabsModel {
  return without(model, key, (file) => isUnder(file.path, path))
}
function without(model: TabsModel, key: FolderKey, goes: (file: OpenFile) => boolean): TabsModel {
  const tabs = tabsOf(model, key)
  const open = tabs.open.filter((file) => !goes(file))
  if (open.length === tabs.open.length) return model
  if (open.some((file) => file.path === tabs.current)) return put(model, key, { ...tabs, open })
  // The neighbour on the right, else the last one.
  const from = tabs.open.findIndex((file) => file.path === tabs.current)
  const next = tabs.open.slice(from).find((file) => !goes(file)) ?? open.at(-1)
  return put(model, key, { open, current: next?.path ?? null })
}

/**
 * A file or folder has another name: its tabs go with it, texts and all. A tab that already has the new name stands for a file
 * that is gone; when it holds work both stay, and the renamed one is found gone at its old name.
 */
export function renamed(model: TabsModel, key: FolderKey, from: string, to: string): TabsModel {
  const tabs = tabsOf(model, key)
  const nameNow = (path: string) => (isUnder(path, from) ? to + path.slice(from.length) : path)
  const held = new Set(
    tabs.open.filter((file) => !isUnder(file.path, from) && holdsWork(file)).map((f) => f.path),
  )
  const moves = (file: OpenFile) => isUnder(file.path, from) && !held.has(nameNow(file.path))
  const taken = new Set(tabs.open.filter(moves).map((file) => nameNow(file.path)))
  if (taken.size === 0) return model
  const open = tabs.open
    .filter((file) => moves(file) || !taken.has(file.path))
    .map((file) => (moves(file) ? { ...file, path: nameNow(file.path) } : file))
  const { current } = tabs
  return put(model, key, {
    open,
    current: current !== null && taken.has(nameNow(current)) ? nameNow(current) : current,
  })
}

const agreed = (file: OpenFile, text: string, etag: string, eol: Eol): OpenFile => ({
  ...{ ...file, base: { text, etag }, disk: null, other: null, sent: null, eol },
})

/** What the disk has now. `turn`: of the file when the read began. */
export function loaded(
  model: TabsModel,
  key: FolderKey,
  path: string,
  latest: Latest,
  turn: number,
): TabsModel {
  return edit(model, key, at(path), (was) => {
    if (was.turn !== turn || was.saving) return was
    const fixed = latest.kind === 'text' ? (latest.fixed ?? null) : null
    const file = was.fixed === fixed ? was : { ...was, fixed }
    if (latest.kind === 'gone') {
      if (file.disk?.gone) return file
      return { ...file, other: null, disk: { etag: null, text: null, gone: true, eol: file.eol } }
    }
    const typed = file.text !== null && file.text !== file.base?.text
    if (latest.kind === 'other') {
      if (typed) return { ...file, disk: { etag: null, text: null, gone: false, eol: file.eol } }
      return { ...file, text: null, base: null, disk: null, other: latest }
    }
    const { text, etag, eol } = latest
    // The version the person knows, or one that says what they have or sent.
    if (etag === file.base?.etag) return file.disk ? agreed(file, text, etag, eol) : file
    if (file.text === text || file.sent === text) return agreed(file, text, etag, eol)
    if (typed) return { ...file, disk: { etag, text, gone: false, eol } }
    return { ...agreed(file, text, etag, eol), text }
  })
}

export function typed(model: TabsModel, key: FolderKey, path: string, text: string): TabsModel {
  return edit(model, key, at(path), (file) =>
    file.text === null || file.text === text ? file : { ...file, text, problem: null },
  )
}

export function noted(
  model: TabsModel,
  key: FolderKey,
  path: string,
  note: OpenFile['note'],
): TabsModel {
  return edit(model, key, at(path), (file) => ({ ...file, note }))
}

const saves = (id: string) => (file: OpenFile) => file.saving?.id === id

export function saveStarted(model: TabsModel, key: FolderKey, path: string, id: string): TabsModel {
  return edit(model, key, at(path), (file) =>
    file.text === null || file.saving
      ? file
      : { ...file, saving: { id, text: file.text }, problem: null, turn: file.turn + 1 },
  )
}

/** The answer belongs to the save, not to what is on the screen by then (fixed-bugs-1 #27). */
export function saveDone(model: TabsModel, key: FolderKey, id: string, etag: string): TabsModel {
  return edit(model, key, saves(id), (file) => ({
    ...agreed(file, file.saving!.text, etag, file.eol),
    ...{ saving: null, turn: file.turn + 1 },
  }))
}

/** Another version was there. `disk` may be the very text that was sent: an answer got lost. */
export function saveRefused(model: TabsModel, key: FolderKey, id: string, disk: OnDisk): TabsModel {
  return edit(model, key, saves(id), (file) => {
    const { text } = file.saving!
    const next = { ...file, saving: null, turn: file.turn + 1 }
    if (disk.text !== null && disk.etag !== null)
      if (disk.text === text || disk.text === file.sent || disk.text === file.text)
        return agreed(next, disk.text, disk.etag, disk.eol)
    return { ...next, disk }
  })
}

/** No answer, or a refusal that says nothing about the file. */
export function saveFailed(
  model: TabsModel,
  key: FolderKey,
  id: string,
  problem: string,
): TabsModel {
  return edit(model, key, saves(id), (file) => ({
    ...{ ...file, saving: null, sent: file.saving!.text, problem, turn: file.turn + 1 },
  }))
}

/** "Keep mine" and "Save again as a new file": the person has seen the other version; the next save goes over it. */
export function keptMine(model: TabsModel, key: FolderKey, path: string): TabsModel {
  return edit(model, key, at(path), (file) => {
    if (!file.disk) return file
    const { etag, text, gone } = file.disk
    // The etag of something that is no text now isn't known: the save is refused once and brings it.
    const known = gone ? null : (etag ?? file.base?.etag ?? null)
    return { ...file, base: { text, etag: known }, disk: null }
  })
}

/** "Take theirs": what was typed is given up. */
export function tookTheirs(model: TabsModel, key: FolderKey, path: string): TabsModel {
  return edit(model, key, at(path), (file) => {
    const { disk } = file
    if (!disk || disk.text === null || disk.etag === null) return file
    return { ...agreed(file, disk.text, disk.etag, disk.eol), text: disk.text, problem: null }
  })
}

/** Every folder with something to lose in its tabs, and in how many files. */
export const workUnderAll = (model: TabsModel): { key: FolderKey; count: number }[] =>
  Object.entries(model).flatMap(([key, { open }]) => {
    const count = open.filter(holdsWork).length
    return count > 0 ? [{ key, count }] : []
  })
