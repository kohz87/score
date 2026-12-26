import { useLayoutEffect, useRef } from 'react'

/** Asks once more for the checks before a start whose read was lost: nothing else asks for them again. */
export function CheckAgain({ busy, again }: { busy: boolean; again: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  // Once the checks are there the button goes, and the focus with it: the list takes it.
  useLayoutEffect(() => {
    const own = button.current
    const list = own?.closest<HTMLElement>('section')
    return () => {
      if (document.activeElement !== own) return
      queueMicrotask(() => {
        if (list?.isConnected && document.activeElement === document.body) list.focus()
      })
    }
  }, [])
  return (
    <button
      ref={button}
      type="button"
      className="btn sm"
      // Not `disabled` while it asks: that would drop the focus.
      aria-disabled={busy}
      onClick={() => {
        if (!busy) again()
      }}
    >
      {busy ? 'Checking…' : 'Check again'}
    </button>
  )
}
