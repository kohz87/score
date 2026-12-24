import { useLayoutEffect } from 'react'
import { isTouchDevice } from '../data/send-key.ts'

/** Less than this is a browser bar that came or went, not a keyboard. */
const KEYBOARD_MIN = 100

/** A phone's keyboard covers the page without making it smaller, so the shell is told how much of it is covered. */
export function useKeyboardRoom(on = true) {
  useLayoutEffect(() => {
    const view = window.visualViewport
    if (!on || !view || !isTouchDevice()) return
    const page = document.documentElement
    const fit = () => {
      const covered = view.scale > 1.01 ? 0 : Math.round(window.innerHeight - view.height)
      if (covered < KEYBOARD_MIN) {
        page.style.removeProperty('--keyboard')
        delete page.dataset.keyboard
        return
      }
      page.style.setProperty('--keyboard', `${covered}px`)
      page.dataset.keyboard = 'open'
      // The browser may have moved the page up to show the text; the shell now ends above the keyboard by itself.
      if (view.offsetTop > 0) window.scrollTo(0, 0)
    }
    fit()
    view.addEventListener('resize', fit)
    return () => {
      view.removeEventListener('resize', fit)
      page.style.removeProperty('--keyboard')
      delete page.dataset.keyboard
    }
  }, [on])
}
