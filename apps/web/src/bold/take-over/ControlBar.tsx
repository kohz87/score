import { useEffect, useRef, useState, type RefObject } from 'react'
import type { BotInputEvent } from '@score/contract'
import { readClipboardText } from '../../data/clipboard.ts'
import { clock } from '../security-lock.ts'
import type { ScreenKind } from '../screens/screen-state.ts'
import { press, SHORTCUTS, textToEvents } from './keysyms.ts'
import { IDLE_SECONDS } from './use-control-session.ts'

const byLabel = (label: string) => SHORTCUTS.find((shortcut) => shortcut.label === label)!
const CTRL_C = byLabel('Ctrl+C')
const ESC = byLabel('Esc')
const MORE_KEYS = SHORTCUTS.filter((shortcut) => shortcut !== CTRL_C && shortcut !== ESC)

/** The keys card beside the screen while in control (prototype): until when, a field to type from, and the keys a page can't catch. */
export function ControlBar({
  agentName,
  kind = 'desktop',
  screenName = `${agentName}’s ${kind}`,
  boxRef,
  lastInputAt,
  push,
}: {
  agentName: string
  kind?: ScreenKind
  screenName?: string | undefined
  boxRef: RefObject<HTMLDivElement | null>
  lastInputAt: { current: number }
  push: (...events: BotInputEvent[]) => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const [menu, setMenu] = useState(false)
  const [text, setText] = useState('')
  const [pasteFailed, setPasteFailed] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const keyboard = useRef<HTMLInputElement>(null)
  // The text the last composition sent, so Safari's trailing input event doesn't send it twice.
  const composed = useRef<string | null>(null)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const left = Math.max(0, IDLE_SECONDS - (now - (lastInputAt.current || now)) / 1000)
  const paste = async () => {
    const copied = await readClipboardText()
    setPasteFailed(copied === null)
    if (copied === null) field.current?.focus()
    else if (copied) push(...textToEvents(copied))
  }

  return (
    <div className="bold-to-bar" data-protected="flex">
      <h2>You have control</h2>
      <p>
        {agentName} waits until you give it back, or for{' '}
        <strong className="bold-to-clock">{clock(left)}</strong> without input.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const typed = text
          setText('')
          if (typed) push(...textToEvents(typed))
        }}
      >
        <input
          ref={field}
          type="text"
          aria-label={`Text to type on ${screenName}`}
          placeholder="Type to the screen, Enter sends"
          autoComplete="off"
          autoCapitalize="off"
          enterKeyHint="send"
          spellCheck={false}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </form>
      {pasteFailed && (
        <p role="status">
          Your browser keeps the clipboard to itself. Paste into the field, then press Enter.
        </p>
      )}
      <div className="bold-to-keys">
        <button type="button" className="bold-to-tool" onClick={() => push(...CTRL_C.events)}>
          Ctrl+C
        </button>
        <button type="button" className="bold-to-tool" onClick={() => push(...ESC.events)}>
          Esc
        </button>
        <button type="button" className="bold-to-tool" onClick={() => void paste()}>
          Paste
        </button>
        <button type="button" className="bold-to-tool" onClick={() => keyboard.current?.focus()}>
          Keyboard
        </button>
        <span className="bold-to-menu">
          <button
            type="button"
            className="bold-to-tool"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((open) => !open)}
          >
            More keys
          </button>
          {menu && (
            <span className="bold-to-menu-list" role="menu">
              {MORE_KEYS.map((shortcut) => (
                <button
                  key={shortcut.label}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    push(...shortcut.events)
                    setMenu(false)
                    boxRef.current?.focus()
                  }}
                >
                  {shortcut.label}
                </button>
              ))}
            </span>
          )}
        </span>
      </div>
      {/* The phone's keyboard: a visually hidden field whose input is sent as key presses. */}
      <input
        ref={keyboard}
        className="bold-to-sr"
        type="text"
        aria-label="Keyboard input for the screen"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value=""
        onChange={() => undefined}
        onInput={(event) => {
          const native = event.nativeEvent as InputEvent
          // Composition (IME, swipe keyboards) is sent once, when it ends, not as every intermediate guess. Safari fires
          // compositionend before the composition's last input event, which then carries the same text again.
          if (
            native.isComposing ||
            native.inputType === 'insertCompositionText' ||
            native.inputType === 'insertFromComposition'
          )
            return
          if (composed.current !== null && native.data === composed.current) {
            composed.current = null
            return
          }
          composed.current = null
          if (native.inputType === 'deleteContentBackward') push(...press(0xff08))
          else if (native.data) push(...textToEvents(native.data))
        }}
        onCompositionEnd={(event) => {
          if (event.data) push(...textToEvents(event.data))
          composed.current = event.data || null
          // Safari's trailing input event comes in the same task; anything later is new typing, never swallowed.
          setTimeout(() => {
            composed.current = null
          }, 0)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') push(...press(0xff0d))
          else if (event.key === 'Backspace') push(...press(0xff08))
        }}
      />
    </div>
  )
}
