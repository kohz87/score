import { useEffect, useRef } from 'react'
import { isPersonBusy } from './menu-primitives.tsx'

/**
 * On a phone, opening a chat (or one of its topics) puts the focus on its title, for who listens to the page. The topics
 * can load long after that: by then the focus is the person's, wherever they took it, a button included. So the title gets
 * it only while nothing has it, or while it is still where it was when the chat was opened.
 */
export function useTitleFocus(phone: boolean, address: string, jobId: string | null) {
  /** Nobody has moved the focus since the chat was opened. */
  const untouched = useRef(false)
  const shown = useRef<string | null>(null)

  useEffect(() => {
    const moved = () => {
      untouched.current = false
    }
    // A frame later: the menu that opened the chat gives the focus back to its button first.
    const frame = requestAnimationFrame(() => {
      untouched.current = true
      document.addEventListener('focusin', moved)
    })
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('focusin', moved)
    }
  }, [address])

  // After the effect above, so that a chat whose topics are there at once is still untouched here.
  useEffect(() => {
    if (phone && !jobId) return
    const frame = requestAnimationFrame(() => {
      const free = untouched.current || document.activeElement === document.body
      if (phone && shown.current !== jobId && free && !isPersonBusy())
        document.querySelector<HTMLElement>('[data-phone-chat-title]')?.focus()
      shown.current = jobId
      untouched.current = false
    })
    return () => cancelAnimationFrame(frame)
  }, [address, jobId, phone])
}
