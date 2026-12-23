import { useRef, useState, type KeyboardEvent } from 'react'
import { MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { nameOf, parentOf, written } from './code-words.ts'
import {
  canSave,
  holdsWork,
  isUnsaved,
  tabsOf,
  type FolderKey,
  type OpenFile,
  type TabsModel,
} from './tabs-model.ts'
import type { TabsSession } from './tabs-session.ts'

/** Two files of one name also say their folder. */
function wordsOf(file: OpenFile, open: readonly OpenFile[]) {
  const name = nameOf(file.path)
  const twice = open.some((one) => one !== file && nameOf(one.path) === name)
  return { name: written(name), folder: twice ? written(nameOf(parentOf(file.path)) || '/') : '' }
}

/** The open files. "●" is a text that isn't saved, and closing such a one asks. */
export function CodeTabs({
  folder,
  model,
  session,
  onChoose,
}: {
  folder: FolderKey
  model: TabsModel
  session: TabsSession
  /** A tab was pressed, also the one that is open. */
  onChoose: () => void
}) {
  const { open, current } = tabsOf(model, folder)
  const row = useRef<HTMLDivElement>(null)
  const [asks, setAsks] = useState<string | null>(null)
  const asked = open.find(({ path }) => path === asks)
  function close(file: OpenFile) {
    if (holdsWork(file)) setAsks(file.path)
    else session.close(folder, file.path)
  }
  function onKeyDown(event: KeyboardEvent, at: number) {
    if (event.key === 'Delete') {
      event.preventDefault()
      return close(open[at]!)
    }
    const to = {
      ...{ ArrowRight: (at + 1) % open.length, ArrowLeft: (at - 1 + open.length) % open.length },
      ...{ Home: 0, End: open.length - 1 },
    }[event.key]
    if (to === undefined) return
    event.preventDefault()
    session.open(folder, open[to]!.path)
    onChoose()
    row.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus()
  }
  if (open.length === 0) return null
  return (
    <>
      <div ref={row} className="code-tabs" role="tablist" aria-label="Open files">
        {open.map((file, at) => {
          const { name, folder: inside } = wordsOf(file, open)
          const on = file.path === current
          return (
            <span key={file.path} className="code-tab" data-on={on || undefined} role="none">
              <button
                type="button"
                role="tab"
                aria-selected={on}
                aria-label={`${name}${inside && ` in ${inside}`}${isUnsaved(file) ? ', not saved' : ''}`}
                tabIndex={on ? 0 : -1}
                title={written(file.path)}
                onClick={() => {
                  session.open(folder, file.path)
                  onChoose()
                }}
                onKeyDown={(event) => onKeyDown(event, at)}
                // The middle button closes, as in a browser.
                onAuxClick={(event) => event.button === 1 && close(file)}
              >
                {name}
                {inside && <span className="code-quiet">{inside}</span>}
                {isUnsaved(file) && <span aria-hidden="true">●</span>}
              </button>
              <button
                type="button"
                className="code-tab-close"
                tabIndex={on ? 0 : -1}
                aria-label={`Close ${name}`}
                onClick={() => close(file)}
              >
                ×
              </button>
            </span>
          )
        })}
      </div>
      {asked && (
        <CloseDialog
          file={asked}
          onClose={() => setAsks(null)}
          onGiveUp={() => {
            setAsks(null)
            session.close(folder, asked.path)
          }}
          onSave={() => {
            setAsks(null)
            void session.save(folder, asked.path).then(() => {
              const now = tabsOf(session.getSnapshot().model, folder).open.find(
                ({ path }) => path === asked.path,
              )
              // It stays when the save failed, or when something else is left in it.
              if (now && !holdsWork(now)) session.close(folder, asked.path)
            })
          }}
        />
      )}
    </>
  )
}

function CloseDialog({
  file,
  onClose,
  onGiveUp,
  onSave,
}: {
  file: OpenFile
  onClose: () => void
  onGiveUp: () => void
  onSave: () => void
}) {
  const name = written(nameOf(file.path))
  return (
    <MoveFrame
      title={canSave(file) ? `Save ${name} before it closes?` : `Close ${name}?`}
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn ghost bold-move-cancel" autoFocus onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn danger" onClick={onGiveUp}>
            {canSave(file) ? 'Don’t save' : 'Close it'}
          </button>
          {canSave(file) && (
            <button type="button" className="btn primary" onClick={onSave}>
              Save
            </button>
          )}
        </>
      }
    >
      <p>
        {isUnsaved(file)
          ? 'What you wrote in it is only here, and goes with the tab.'
          : 'The comment you began on it goes with the tab.'}
      </p>
    </MoveFrame>
  )
}
