import { useLayoutEffect, type RefObject } from 'react'
import { isTouchDevice } from '../../data/send-key.ts'
import { useKeyboardRoom } from '../use-keyboard-room.ts'

const GAP = 8

/**
 * Keeps the box and its buttons in sight while the person is in it: when it opens, when it grows with the text, and when the
 * chat gets shorter (a keyboard, a taller message box below). Nothing else moves the chat: an answer coming in below doesn't.
 * On a phone the box is never taller than the chat shows, so its buttons stay above the keyboard.
 */
export function useEditInView(
  root: RefObject<HTMLElement | null>,
  field: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    const box = root.current
    const stream = box?.closest<HTMLElement>('.stream')
    if (!box || !stream) return
    const below = () =>
      box.getBoundingClientRect().bottom + GAP - stream.getBoundingClientRect().bottom
    const touch = isTouchDevice()
    const above = () => stream.getBoundingClientRect().top + GAP - box.getBoundingClientRect().top
    const reveal = () => {
      const hidden = below()
      if (hidden > 0) stream.scrollTop += hidden
      // There a long message's box is shorter than the message was, so from the message's end it lies above what shows.
      else if (touch && above() > 0) stream.scrollTop -= above()
    }
    let seen = true
    const fit = () => {
      const rest = box.offsetHeight - (field.current?.offsetHeight ?? 0)
      const room = Math.max(72, stream.clientHeight - rest - 2 * GAP)
      if (touch) box.style.setProperty('--edit-max', `${room}px`)
      const text = document.activeElement
      if (!text || !box.contains(text)) return
      if (seen) reveal()
      // The caret at the end of a text longer than its box is in sight too; browsers scroll to it only on typing.
      if (text instanceof HTMLTextAreaElement && text.selectionStart === text.value.length)
        text.scrollTop = text.scrollHeight
    }
    const onScroll = () => {
      seen = below() <= GAP && (!touch || above() <= GAP)
    }
    fit()
    reveal()
    stream.addEventListener('scroll', onScroll, { passive: true })
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null
    sizes?.observe(stream)
    sizes?.observe(box)
    return () => {
      stream.removeEventListener('scroll', onScroll)
      sizes?.disconnect()
    }
  }, [root, field])

  useKeyboardRoom()
}
