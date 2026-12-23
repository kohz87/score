import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import { codeFolds, FOLDS_OVER, lineOfHit, linesOf } from './code-fold.ts'

/** The text of a chat whose code folds, as `<message>/<part>`; null everywhere else, where code stays as it is. */
export const CodeFoldContext = createContext<string | null>(null)

/** Where a block stands in its text, and whether it is still being written (markdown-code.ts). */
export type BlockPlace = { n?: string | undefined; writing?: boolean | undefined }

/**
 * Browsers keep what stands below a block in its place when the block grows above it; here its top stays, and what opens
 * comes out below. Off for the two frames of the change.
 */
function holdTop(figure: HTMLElement | null) {
  let scroller = figure?.parentElement
  while (
    scroller &&
    (scroller.scrollHeight <= scroller.clientHeight ||
      !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
  )
    scroller = scroller.parentElement
  if (!scroller) return
  const element = scroller
  element.style.setProperty('overflow-anchor', 'none')
  requestAnimationFrame(() => {
    // Chrome remembers what it held on to and would catch up later; it forgets that when the place changes.
    const { scrollTop } = element
    for (const top of [scrollTop + 1, scrollTop - 1, scrollTop]) element.scrollTop = top
    requestAnimationFrame(() => void element.style.removeProperty('overflow-anchor'))
  })
}

/**
 * Folds one code block of a chat. Folded, its `pre` is a window on the whole code: at the first lines, or at the last ones
 * while they are written. `shown`: the code is drawn, not a preview in its place.
 */
export function useCodeFold(
  code: string,
  { n, writing = false }: BlockPlace,
  shown: boolean,
  figure: RefObject<HTMLElement | null>,
  pre: RefObject<HTMLPreElement | null>,
) {
  const place = useContext(CodeFoldContext)
  const key = place !== null && n !== undefined ? `${place}/${n}` : null
  const lines = useMemo(() => linesOf(code), [code])
  const folds = key !== null && lines > FOLDS_OVER
  const kept = useSyncExternalStore(codeFolds.subscribe, () => codeFolds.open(key))
  const hit = useSyncExternalStore(codeFolds.subscribe, codeFolds.hit)
  const found = useSyncExternalStore(codeFolds.subscribe, () => codeFolds.found(key))
  const folded = folds && kept !== true

  /** Where the person left the code, for when it comes back in the place of a preview. */
  const left = useRef({ top: 0, left: 0 })
  const closing = useRef(false)

  useEffect(() => {
    if (key === null || !hit || !key.startsWith(`${hit.messageId}/`)) return
    const line = lineOfHit(code, hit.snippet)
    if (line !== null) codeFolds.arrive(key, line, folds)
  }, [code, folds, hit, key])

  useLayoutEffect(() => {
    if (shown) pre.current?.scrollTo?.(left.current)
  }, [pre, shown])

  useLayoutEffect(() => {
    const element = pre.current
    if (!folded || !shown || !element) return
    element.scrollTo?.({ top: writing ? element.scrollHeight : 0 })
  }, [code, folded, pre, shown, writing])

  useLayoutEffect(() => {
    if (!folded || !closing.current) return
    closing.current = false
    // From far down the head of the block comes back; when it is in view nothing moves.
    figure.current?.firstElementChild?.scrollIntoView?.({ block: 'nearest' })
  }, [figure, folded])

  useLayoutEffect(() => {
    const element = pre.current
    if (found === null || folded || !element) return
    const middle = (element.scrollHeight * (found + 0.5)) / lines
    element.scrollTo?.({ top: middle - element.clientHeight / 2 })
    // Only for the line that was found: the code may grow later.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, folded])

  function onScroll() {
    const element = pre.current
    if (!element) return
    left.current = { top: folded ? 0 : element.scrollTop, left: element.scrollLeft }
    if (!folded || key === null) return
    // A person can't scroll the window up or down. The browser does, to show what it found or what is being selected.
    const rest = writing ? element.scrollHeight - element.clientHeight : 0
    if (Math.abs(element.scrollTop - rest) <= 4) return
    holdTop(figure.current)
    codeFolds.set(key, true)
  }

  return {
    ...{ onScroll, lines, folded, writing },
    /** The person opened or folded it: the chat doesn't scroll for what changes here (follow-end.ts). */
    touched: kept !== undefined,
    hit: found !== null,
    toggle:
      folds && shown
        ? () => {
            closing.current = !folded
            holdTop(figure.current)
            codeFolds.set(key, folded)
          }
        : null,
  }
}
