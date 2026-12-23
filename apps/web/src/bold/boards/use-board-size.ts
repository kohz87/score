import { boardSized } from '@score/contract'
import { useRef } from 'react'
import type { Fit } from './board-fit.ts'
import type { Box, Point } from './board-geometry.ts'
import type { BoardModel } from './board-model.ts'
import type { BoardSession } from './board-session.ts'
import { resized, type Grip } from './board-size.ts'
import type { BoardView } from './board-view.ts'
import { sizeWords } from './board-words.ts'

/** Making the chosen card larger and smaller, by a corner, a side or a key; the new size is said once it is let go. */
export function useBoardSize({
  raw,
  view,
  fit,
  draft,
  session,
  say,
}: {
  /** The cards as they are stored, and as they are drawn (use-board-fit.ts). */
  raw: BoardView | null
  view: BoardView | null
  fit: Fit
  draft: BoardModel['draft']
  session: BoardSession
  say: (words: string) => void
}) {
  const words = useRef<string | null>(null)

  /** The card once it was pulled so far, never too small for its text, and what is said of it. */
  function pulled(id: string, grip: Grip, from: Box, by: Point, keep = false) {
    const card = raw?.byId.get(id)
    if (!card) return null
    // The press that pulls also ends the typing, which is saved only after it.
    const written = draft?.id === id ? { ...card, text: draft.text } : card
    const least = { w: fit.narrow(written), h: (w: number) => fit.high(written, w) }
    const pull = { id, ...resized(from, grip, by, { image: card.image, keep, least }) }
    const { w, h } = boardSized(card, pull)
    return { pull, words: sizeWords({ w, h: Math.max(h, fit.high(written, w)) }) }
  }
  return {
    byKey(id: string, side: 'e' | 's', by: number) {
      const from = view?.byId.get(id)
      const next = from && pulled(id, side, from, { x: by, y: by })
      if (next) session.resize(next.pull, from, () => say(next.words))
    },
    byPointer(id: string, grip: Grip, from: Box, by: Point, keep: boolean) {
      const next = pulled(id, grip, from, by, keep)
      if (!next) return
      words.current = next.words
      session.act((now) => ({ ...now, drag: next.pull }))
    },
    /** The pointer let go, or `false`: nothing came of it. */
    ended(done: boolean) {
      if (done && words.current !== null) say(words.current)
      words.current = null
    },
  }
}
