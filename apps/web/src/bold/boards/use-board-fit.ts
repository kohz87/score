import { useLayoutEffect, useMemo, useState } from 'react'
import { fitOf, fitted, NO_FIT, type Fit, type Fitted, type TextSize } from './board-fit.ts'
import type { BoardModel } from './board-model.ts'
import type { BoardView } from './board-view.ts'

/** Texts of cards that nobody sees, on the page itself: so the letters and where a line ends are the page's own. */
function probeOn(page: Element) {
  const probe = document.createElement('div')
  probe.className = 'board-probe'
  probe.ariaHidden = 'true'
  // A tree of its own, which takes the letters over from the page: the page has rules with `:has()`, and by those each text
  // that comes and goes here had every card styled anew, a quarter of a second with 2,000 of them.
  const inside = probe.attachShadow({ mode: 'open' })
  page.append(probe)
  const show = (texts: readonly { text: string; bold: boolean; width?: number }[]) => {
    inside.replaceChildren(
      ...texts.map(({ text, bold, width }) => {
        const one = document.createElement('div')
        one.dir = 'auto'
        one.textContent = text
        one.style.width = width === undefined ? 'min-content' : `${width}px`
        // Where a word is broken only because it doesn't fit, it isn't to be broken here.
        if (width === undefined) one.style.overflowWrap = 'normal'
        if (bold) one.style.fontWeight = '600'
        return one
      }),
    )
    const seen = Array.from(inside.children, (one) => one.getBoundingClientRect())
    // No text stands twice on the page.
    inside.replaceChildren()
    return seen
  }
  const size: TextSize = {
    high: (texts) => show(texts).map(({ height }) => height),
    widest: (text, bold) => show([{ text, bold }])[0]!.width,
  }
  return { size, end: () => probe.remove() }
}

/** The board as it is drawn: no card cuts its words. */
export function useBoardFit(raw: BoardView | null, draft: BoardModel['draft']) {
  const [{ fit, known }, set] = useState<{ fit: Fit; known: Fitted }>(() => ({
    ...{ fit: NO_FIT, known: new WeakMap() },
  }))
  // Before the first card is painted, for none should be seen growing.
  useLayoutEffect(() => {
    const { size, end } = probeOn(document.querySelector('.board-page') ?? document.body)
    const again = () => set({ fit: fitOf(size), known: new WeakMap() })
    again()
    // Letters that come later are wider or narrower than those that stood in for them.
    const { fonts } = document as { fonts?: FontFaceSet }
    fonts?.addEventListener('loadingdone', again)
    return () => {
      fonts?.removeEventListener('loadingdone', again)
      end()
    }
  }, [])
  const view = useMemo(() => raw && fitted(raw, fit, draft, known), [raw, fit, draft, known])
  return { view, fit }
}
