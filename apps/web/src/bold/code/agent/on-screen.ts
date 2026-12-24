import type { CodeAboutPart } from '@score/contract'
import type { ChosenLines } from '../../../components/code-editor-lines.ts'
import type { GoesAlong } from '../../../routes/chat/composer-types.ts'
import { partsOfKey, type FolderKey } from '../tabs-model.ts'

// What goes along with a message from Code (RT.U4-13): what is on the screen, without what the person took off. Pure, and the
// chips over the box and the message are made of the same `partsOf`, so what is sent is what was shown.

/** What the page shows now. */
export interface Shown {
  folder: FolderKey
  /** The folder's name. */
  name: string
  /** The file in the middle; null when there is none, or none that is there. */
  path: string | null
}
export type Part = 'folder' | 'file' | 'lines'
export interface Choice {
  /** Lines chosen in the text of a file. */
  chosen: (ChosenLines & { at: string }) | null
  /** Taken off, for as long as this is on the screen. */
  off: { part: 'folder' | 'file'; at: string } | null
}
export const NOTHING: Choice = { chosen: null, off: null }

export const placeOf = ({ folder, path }: Shown): string => `${folder}\n${path ?? ''}`

export interface Parts {
  folder: string | null
  path: string | null
  lines: ChosenLines | null
}
export function partsOf(shown: Shown, { chosen, off }: Choice): Parts {
  const at = placeOf(shown)
  const without = off?.at === at ? off.part : null
  if (without === 'folder') return { folder: null, path: null, lines: null }
  const path = without === 'file' ? null : shown.path
  return { folder: shown.name, path, lines: path !== null && chosen?.at === at ? chosen : null }
}

/** Null: the message goes without anything, as one written under Chats. */
export function goesAlong(shown: Shown, choice: Choice): GoesAlong | null {
  const { folder: name, path, lines } = partsOf(shown, choice)
  if (name === null) return null
  const { ref: folder, root } = partsOfKey(shown.folder)
  const range = lines && { from: lines.from, to: lines.to }
  const part: CodeAboutPart = { kind: 'code', folder, name, worksIn: folder, path, lines: range }
  return { request: { folder, root, path, lines: lines && { ...range!, text: lines.text } }, part }
}

/** Kept beside the page, so that choosing lines doesn't draw all of it anew. */
export function createScreen() {
  let state = NOTHING
  /** The lines that went with the last message. */
  let went: Choice['chosen'] = null
  const listeners = new Set<() => void>()
  const asked = new Set<() => void>()
  const put = (next: Choice) => {
    if (next === state) return
    state = next
    listeners.forEach((listener) => listener())
  }
  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    choose(shown: Shown, lines: ChosenLines | null) {
      const was = state.chosen
      if (lines === null ? was === null : was?.at === placeOf(shown) && same(was, lines)) return
      put({ ...state, chosen: lines && { ...lines, at: placeOf(shown) } })
    },
    takeOff(shown: Shown, part: Part) {
      if (part === 'lines') return put({ ...state, chosen: null })
      put({ chosen: null, off: { part, at: placeOf(shown) } })
    },
    /** The person asks about this file, or puts back what they took off. */
    putBack: () => put({ ...state, off: null }),
    /** At the press on Send. */
    goes(shown: Shown): GoesAlong | null {
      went = state.chosen
      return goesAlong(shown, state)
    },
    /** The next message isn't about the same lines. Those chosen while this one was on its way stay. */
    sent() {
      if (!went || state.chosen !== went) return
      put({ ...state, chosen: null })
      asked.forEach((listener) => listener())
    },
    onSent(listener: () => void) {
      asked.add(listener)
      return () => void asked.delete(listener)
    },
  }
}
export type Screen = ReturnType<typeof createScreen>
const same = (one: ChosenLines, other: ChosenLines) =>
  one.from === other.from && one.to === other.to && one.text === other.text
