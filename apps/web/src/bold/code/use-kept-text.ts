import { useState } from 'react'

/** A text half written, kept in the tab's storage: it outlives the sheet it stands in and a reload. */
export function useKeptText(key: string): [string, (text: string) => void] {
  const [text, setText] = useState(() => {
    try {
      return window.sessionStorage.getItem(key) ?? ''
    } catch {
      return ''
    }
  })
  return [
    text,
    (next) => {
      setText(next)
      try {
        if (next === '') window.sessionStorage.removeItem(key)
        else window.sessionStorage.setItem(key, next)
      } catch {
        // Then it is there until the page is left.
      }
    },
  ]
}
