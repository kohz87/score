import fc from 'fast-check'
import { expect, test } from 'vitest'
import { isTerminalShortcut } from './terminal-shortcut.ts'

// 2.1.3 (f5fd20d8): Ctrl/Cmd+` ignores held keys and IME composition, and never fires with Alt or Shift or another key.
const flags = fc.record({
  ctrlKey: fc.boolean(),
  metaKey: fc.boolean(),
  altKey: fc.boolean(),
  shiftKey: fc.boolean(),
  repeat: fc.boolean(),
  isComposing: fc.boolean(),
  key: fc.constantFrom('`', 'a', '~', 'Escape', 'Dead'),
})

test('over the page body, it fires exactly for a fresh Ctrl or Cmd with a bare backtick', () => {
  fc.assert(
    fc.property(flags, (init) => {
      let seen = false
      const handler = (event: Event) => {
        seen = isTerminalShortcut(event as KeyboardEvent)
      }
      document.addEventListener('keydown', handler)
      document.body.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true }))
      document.removeEventListener('keydown', handler)
      const expected =
        init.key === '`' &&
        (init.ctrlKey || init.metaKey) &&
        !init.altKey &&
        !init.shiftKey &&
        !init.repeat &&
        !init.isComposing
      expect(seen).toBe(expected)
    }),
    { numRuns: 120 },
  )
})

test('inside the terminal it still backs out, but a held key or composition never toggles', () => {
  const shell = document.body.appendChild(document.createElement('textarea'))
  shell.className = 'xterm-helper-textarea'
  fc.assert(
    fc.property(
      fc.boolean(),
      fc.boolean(),
      fc.constantFrom('ctrlKey', 'metaKey'),
      (repeat, composing, mod) => {
        let seen = false
        const handler = (event: Event) => {
          seen = isTerminalShortcut(event as KeyboardEvent)
        }
        shell.addEventListener('keydown', handler)
        shell.dispatchEvent(
          new KeyboardEvent('keydown', { key: '`', [mod]: true, repeat, isComposing: composing }),
        )
        shell.removeEventListener('keydown', handler)
        expect(seen).toBe(!repeat && !composing)
      },
    ),
    { numRuns: 30 },
  )
  shell.remove()
})
