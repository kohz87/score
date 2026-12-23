import { useEffect } from 'react'

/** Cards live in the stream, outside this component's tree: focus inside any of them is tracked from the document. */
export function NeedsFocusTracker({ onFocusKey }: { onFocusKey: (key: string) => void }) {
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      const target = event.target instanceof Element ? event.target : null
      // The bell's panel shows the same cards and looks after its own focus (RT.U1-30): the chat behind it lets go.
      if (target?.closest('.bold-needs-panel')) return onFocusKey('')
      const key = target?.closest('[data-pin-key]')?.getAttribute('data-pin-key')
      if (key) onFocusKey(key)
    }
    document.addEventListener('focusin', onFocus)
    return () => document.removeEventListener('focusin', onFocus)
  }, [onFocusKey])
  return null
}
