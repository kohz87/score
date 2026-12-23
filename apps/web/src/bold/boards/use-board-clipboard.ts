import { useEffect, useRef, type RefObject } from 'react'
import { readClipboard } from '../../data/clipboard.ts'
import type { Point } from './board-geometry.ts'
import {
  CLIP_TYPE,
  clipOf,
  clipText,
  fits,
  pastedOf,
  TOO_MANY,
  writeClip,
  type Pasted,
} from './board-clip.ts'
import { pointOn } from './board-sight.ts'
import type { BoardView } from './board-view.ts'

export interface BoardClipboard {
  view: BoardView | null
  /** The chosen cards. */
  ids: ReadonlySet<string>
  /** False while a text is typed, a dialog is open or a connection is made: then nothing here is the board's. */
  ready: boolean
  zoom: number
  scroller: RefObject<HTMLElement | null>
  /** `at`: where the pointer is; without one, in the middle of what is seen. */
  paste(pasted: Pasted, at: Point | null): void
  cut(ids: ReadonlySet<string>): void
  notice(words: string): void
  say(words: string): void
}

/** What was copied last on this page, for the Paste of a menu, which can't read a type of our own from the clipboard. */
let last: { raw: string; text: string } | null = null
const line = (text: string) => text.replace(/\r\n?/g, '\n')
const NO_READ =
  'Your browser doesn’t let Score read the clipboard. Press Control V on the board instead.'
const NOTHING = 'There is nothing on the clipboard that a board takes.'
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/**
 * Copy, cut and paste by the browser's own events, which need no permission and come from its keys and its menu alike. They
 * are the board's only while no field, no selected text and no other part of the page is meant.
 */
export function useBoardClipboard(board: BoardClipboard) {
  const now = useRef(board)
  /** The menu's Copy: these cards, wherever the focus is. */
  const asked = useRef<ReadonlySet<string> | null>(null)
  useEffect(() => {
    now.current = board
  })

  useEffect(() => {
    let pointer: Point | null = null
    const follow = ({ pointerType, clientX, clientY }: PointerEvent) => {
      pointer = pointerType === 'touch' ? null : { x: clientX, y: clientY }
    }
    const isOurs = (event: Event) => {
      const { ready, scroller } = now.current
      const area = scroller.current
      const focus = document.activeElement
      const target = event.target instanceof Element ? event.target : null
      if (!ready || !area || event.defaultPrevented) return false
      if (target?.closest(FIELD) || focus?.closest(FIELD)) return false
      return !focus || focus === document.body || focus.closest('.board-page') !== null
    }
    const copy = (event: ClipboardEvent) => {
      const { view, cut, notice, say } = now.current
      const ids = asked.current ?? now.current.ids
      const selected = window.getSelection()?.isCollapsed === false
      if (!view || !ids.size || !event.clipboardData) return
      if (!asked.current && (!isOurs(event) || selected)) return
      event.preventDefault()
      const clip = clipOf(view, ids)
      if (!fits(clip)) return notice(TOO_MANY)
      last = { raw: writeClip(clip), text: clipText(clip) }
      event.clipboardData.setData(CLIP_TYPE, last.raw)
      event.clipboardData.setData('text/plain', last.text)
      if (event.type === 'cut') return cut(ids)
      say(ids.size === 1 ? 'Copied.' : `${ids.size} cards copied.`)
    }
    const paste = (event: ClipboardEvent) => {
      const data = event.clipboardData
      if (!data || !isOurs(event)) return
      event.preventDefault()
      const { scroller, zoom } = now.current
      const pasted = pastedOf({
        ...{ own: data.getData(CLIP_TYPE), files: [...data.files] },
        ...{ text: data.getData('text/plain'), html: data.getData('text/html') },
      })
      if (!pasted) return now.current.notice(NOTHING)
      const area = scroller.current!
      const under = pointer && document.elementFromPoint?.(pointer.x, pointer.y)
      const over = under && area.contains(under)
      now.current.paste(pasted, over ? pointOn(area, zoom, pointer!) : null)
    }
    document.addEventListener('copy', copy)
    document.addEventListener('cut', copy)
    document.addEventListener('paste', paste)
    window.addEventListener('pointermove', follow, { passive: true })
    return () => {
      document.removeEventListener('copy', copy)
      document.removeEventListener('cut', copy)
      document.removeEventListener('paste', paste)
      window.removeEventListener('pointermove', follow)
    }
  }, [])

  return {
    /** From a menu: a click may copy, and the event above does it. */
    copy() {
      const { view, ids, notice, say } = now.current
      if (!view || !ids.size) return
      const clip = clipOf(view, ids)
      if (!fits(clip)) return notice(TOO_MANY)
      // Also where the browser refuses: Paste on this page still has it.
      last = { raw: writeClip(clip), text: clipText(clip) }
      asked.current = ids
      try {
        if (!document.execCommand('copy')) say('Copied on this page.')
      } catch {
        say('Copied on this page.')
      } finally {
        asked.current = null
      }
    },
    async paste(at: Point | null) {
      const read = await readClipboard()
      if (!read && !last) return now.current.notice(NO_READ)
      const ours = last && (!read || (line(read.text) === line(last.text) && !read.files.length))
      const pasted = pastedOf({
        files: [],
        text: '',
        html: '',
        ...read,
        own: ours ? last!.raw : '',
      })
      if (pasted) now.current.paste(pasted, at)
      else now.current.notice(NOTHING)
    },
  }
}
