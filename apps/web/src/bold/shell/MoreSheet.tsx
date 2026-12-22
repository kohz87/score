import { useEffect, useRef } from 'react'
import type { View } from '../bold-shell-model.ts'
import { SearchIcon, TerminalIcon } from '../BoldIcons.tsx'
import { RAIL_ITEMS } from './rail-items.ts'
import { RailIcon } from './RailIcon.tsx'

type MoreSheetProps = {
  view: View
  terminal: boolean
  onGo: (to: string) => void
  onSearch: () => void
  onTerminal: () => void
  onClose: () => void
}

// The phone's "Go to" sheet: every rail item, Search and Terminal (when offered) in a 4-column grid. A pick closes the
// sheet first, then does its action. Escape and a backdrop click close it through the dialog's own close event.
export function MoreSheet(props: MoreSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
  }, [])

  // close() before the parent unmounts the sheet: only closing a modal dialog puts focus back on the opener, and it
  // has to be back there before an action such as Search remembers where to return to.
  const close = () => {
    const dialog = dialogRef.current
    if (dialog?.open && typeof dialog.close === 'function') dialog.close()
    props.onClose()
  }
  const pick = (action: () => void) => {
    close()
    action()
  }

  return (
    <dialog
      ref={dialogRef}
      className="bold-more"
      aria-label="Go to"
      onClose={props.onClose}
      // Escape: tell the shell at once. The `close` event arrives later, and a reopen in that gap would be lost.
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div className="bold-more-head">
        <strong>Go to</strong>
        <button type="button" className="bold-more-close" onClick={close}>
          Close
        </button>
      </div>
      <div className="bold-more-grid">
        {RAIL_ITEMS.map((item) => {
          const on = props.view === item.view
          return (
            <button
              key={item.to}
              type="button"
              className={`bold-more-item${on ? ' on' : ''}`}
              aria-current={on ? 'page' : undefined}
              data-protected={item.view === 'settings' ? 'raised' : undefined}
              onClick={() => pick(() => props.onGo(item.to))}
            >
              <span className="bold-rail-ico">
                <RailIcon view={item.view} />
              </span>
              {item.label}
            </button>
          )
        })}
        <button type="button" className="bold-more-item" onClick={() => pick(props.onSearch)}>
          <span className="bold-rail-ico">
            <SearchIcon size={16} />
          </span>
          Search
        </button>
        {props.terminal && (
          <button type="button" className="bold-more-item" onClick={() => pick(props.onTerminal)}>
            <span className="bold-rail-ico">
              <TerminalIcon size={16} />
            </span>
            Terminal
          </button>
        )}
      </div>
    </dialog>
  )
}
