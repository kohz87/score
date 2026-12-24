import { holdsWork, type FolderKey, type OpenFile, type TabsModel } from './tabs-model.ts'

// The open tabs and what isn't saved in them, kept in this browser tab, so that loading the page anew loses nothing. Texts that
// are on the disk aren't kept: they are read again.

export type TabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const KEY = 'score.code.tabs'
/** Two bytes for each: 5 MB. */
export const KEPT_MAX_CHARS = 2.5 * 1024 * 1024

type Kept = Pick<OpenFile, 'path'> & Partial<Pick<OpenFile, 'text' | 'base' | 'eol' | 'note'>>
type KeptFolder = { current: string | null; open: Kept[] }

const keptOf = ({ path, text, base, eol, note }: OpenFile): Kept => ({
  path,
  text,
  base,
  eol,
  note,
})

/** False: not all of what isn't saved fits, and the person has to be warned before the page goes. */
export function keepTabs(storage: TabStorage | null, model: TabsModel): boolean {
  const folders: Record<FolderKey, KeptFolder> = {}
  let room = KEPT_MAX_CHARS
  let all = true
  for (const [key, { open, current }] of Object.entries(model)) {
    if (open.length === 0) continue
    const files = open.map((file): Kept => {
      const slim = { path: file.path }
      room -= JSON.stringify(slim).length
      if (!holdsWork(file)) return slim
      const whole = keptOf(file)
      const size = JSON.stringify(whole).length
      if (size > room) {
        all = false
        return slim
      }
      room -= size
      return whole
    })
    folders[key] = { current, open: files }
  }
  const work = Object.values(model).some(({ open }) => open.some(holdsWork))
  try {
    if (!storage) return !work
    if (Object.keys(folders).length === 0) storage.removeItem(KEY)
    else storage.setItem(KEY, JSON.stringify(folders))
    return all
  } catch {
    // Full or forbidden. What is in it is older than the screen: better nothing than that.
    try {
      storage?.removeItem(KEY)
    } catch {
      // Then it can't be read either.
    }
    return !work
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null
const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

function fileFrom(value: unknown): OpenFile[] {
  if (!isObject(value) || typeof value.path !== 'string' || value.path === '') return []
  const base = isObject(value.base)
    ? { text: textOrNull(value.base.text), etag: textOrNull(value.base.etag) }
    : null
  const note =
    isObject(value.note) && typeof value.note.line === 'number' && value.note.line >= 1
      ? { line: value.note.line, text: textOrNull(value.note.text) ?? '' }
      : null
  const text = textOrNull(value.text)
  return [
    {
      ...{ path: value.path, text, note, eol: value.eol === '\r\n' ? '\r\n' : '\n' },
      // A text without what it was typed on: any version on the disk is another one.
      base: text === null ? null : (base ?? { text: null, etag: null }),
      ...{ disk: null, saving: null, sent: null, problem: null, other: null, fixed: null, turn: 0 },
    },
  ]
}

/** What doesn't fit the form is left out, and the rest stays. */
export function readTabs(storage: TabStorage | null): TabsModel {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(KEY) ?? 'null')
    if (!isObject(kept)) return {}
    const model: Record<FolderKey, { open: OpenFile[]; current: string | null }> = {}
    for (const [key, value] of Object.entries(kept)) {
      if (!isObject(value) || !Array.isArray(value.open) || !key.includes('\n')) continue
      const open = value.open.flatMap(fileFrom)
      const once = open.filter((file, at) => open.findIndex((o) => o.path === file.path) === at)
      const current = once.find((file) => file.path === value.current) ?? once[0]
      if (current) model[key] = { open: once, current: current.path }
    }
    return model
  } catch {
    return {}
  }
}

export const tabStorage = (): TabStorage | null => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}
