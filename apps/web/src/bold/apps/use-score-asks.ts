import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react' // prettier-ignore

/** Where Score asks the person for something: a dialog of any kind, or a password. */
const PASSWORD = 'input[type="password"]'
const ASKS = `dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], ${PASSWORD}`
type Asks = 'nothing' | 'something' | 'password'

const isShown = (element: Element): boolean =>
  element.closest('[hidden]') === null && (element.checkVisibility?.() ?? true)

/** It looks at the page and not at a list of dialogs, so a new one can't be forgotten. */
function whatScoreAsks(box: HTMLElement | null): Asks {
  // A dialog that holds the app itself doesn't stand over it.
  const shown = [...document.querySelectorAll(ASKS)].filter(
    (one) => !one.contains(box) && isShown(one),
  )
  if (shown.some((one) => one.matches(PASSWORD))) return 'password'
  return shown.length > 0 ? 'something' : 'nothing'
}

function subscribe(changed: () => void) {
  // It tells of a change before the next key is handled.
  const watch = new MutationObserver(changed)
  watch.observe(document.body, {
    subtree: true,
    childList: true,
    attributeFilter: ['open', 'role', 'aria-modal', 'hidden', 'type'],
  })
  return () => watch.disconnect()
}

/**
 * Whether Score asks the person for something over the app in `box`, and whether the app has to leave the page for it
 * (RT.U3-4). A page in a frame can take the keyboard at any time by calling `focus()`. Measured in Chromium 153: `inert`,
 * `visibility: hidden`, a modal `<dialog>` and taking the focus back again and again don't keep it from that, and the
 * whole password went into the app; the policy made for it (`focus-without-user-activation`) isn't switched on. Only a
 * frame that is gone gets no key. So the app goes at once when there is a field for a password, and for any other
 * question as soon as the keyboard leaves Score's page, which also happens when the person goes to another window.
 */
export function useScoreAsks(box: RefObject<HTMLElement | null>): { asks: boolean; away: boolean } {
  const asks = useSyncExternalStore(subscribe, () => whatScoreAsks(box.current))
  const [taken, setTaken] = useState(false)
  if (taken && asks === 'nothing') setTaken(false)
  const away = asks === 'password' || (taken && asks !== 'nothing')
  const last = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const comes = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && !box.current?.contains(target)) last.current = target
    }
    document.addEventListener('focusin', comes)
    return () => document.removeEventListener('focusin', comes)
  }, [box])

  useLayoutEffect(() => {
    if (asks === 'nothing') return
    const at = document.activeElement
    if (at instanceof HTMLElement && box.current?.contains(at)) at.blur()
    const leaves = () => setTaken(true)
    window.addEventListener('blur', leaves)
    return () => window.removeEventListener('blur', leaves)
  }, [asks, box])

  // The keyboard goes back to where it was in Score.
  useLayoutEffect(() => {
    if (!away) return
    window.focus()
    if (document.activeElement === document.body && last.current?.isConnected) last.current.focus()
  }, [away])

  return { asks: asks !== 'nothing', away }
}
