import { useEffect, useLayoutEffect, useRef } from 'react'
import { isMac } from '../../../routes/knowledge/EditorToolbarControls.tsx'

export type CodeKey = 'file' | 'search' | 'find' | 'replace' | 'line' | 'ask'

/** Which of Code's keys this is, wherever on the page it is pressed; null for all others. */
export function codeKey(event: KeyboardEvent, mac = isMac()): CodeKey | null {
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  const key = event.key.toLowerCase()
  // Option makes another sign of the key on a Mac.
  if (mac && mod && event.altKey && !event.shiftKey && event.code === 'KeyF') return 'replace'
  if (event.altKey) return null
  if (mod && event.shiftKey) return key === 'f' ? 'search' : null
  if (event.shiftKey) return null
  if (mod && key === 'p') return 'file'
  if (mod && key === 'f') return 'find'
  if (mod && key === 'i') return 'ask'
  if (!mac && mod && key === 'h') return 'replace'
  if (event.ctrlKey && !event.metaKey && key === 'g') return 'line'
  return null
}

/**
 * Only while the page of Code is there, so that printing and the browser's own search are as ever elsewhere. A key without a
 * place in `acts` stays the browser's.
 */
export function useCodeKeys(acts: Partial<Record<CodeKey, () => void>>) {
  const latest = useRef(acts)
  useEffect(() => {
    latest.current = acts
  })
  // Gone with the page itself, not a moment later.
  useLayoutEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return
      const key = codeKey(event)
      const act = key && latest.current[key]
      if (!act) return
      event.preventDefault()
      // A question or a small window that is open comes first.
      if (!document.querySelector('dialog[open]')) act()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
}
