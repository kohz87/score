import type { LinuxDesktopDriver } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { settingProblem } from '../setting-problem.ts'
import { Frame } from '../shared-browser/SharedBrowserDialog.tsx'
import { driverQuery, removeDriver } from './driver-queries.ts'
import { namesOf } from './setup-words.ts'
import './desktop-setup.css'

const endsFor = (names: readonly string[]): string => {
  if (names.length === 0) return 'No agent uses a desktop now.'
  const who = namesOf(names)
  return names.length === 1
    ? `The desktop of ${who} goes off now, also in the middle of a round. ${who} goes on without looking.`
    : `The desktops of ${who} go off now, also in the middle of a round. They go on without looking.`
}

/** "Remove": it says whose desktop goes off, and takes no password. */
export function DesktopRemoval({
  driver,
  onClose,
}: {
  driver: LinuxDesktopDriver
  onClose: () => void
}) {
  const id = useId()
  const client = useQueryClient()
  const title = useRef<HTMLHeadingElement>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // Not on "Remove", which one press of a key would then do.
  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  async function remove() {
    setBusy(true)
    try {
      client.setQueryData(driverQuery.queryKey, await removeDriver())
      // The switches of all agents.
      void client.invalidateQueries({ queryKey: ['coding'] })
      void client.invalidateQueries({ queryKey: ['team'] })
      onClose()
    } catch (error) {
      setProblem(settingProblem(error, 'This Score has no Linux desktops.').text)
      setBusy(false)
    }
  }
  return (
    <Frame labelledBy={id} className="bold-ds-window" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void remove()
        }}
      >
        <h2 id={id} ref={title} tabIndex={-1}>
          Remove Cua Driver?
        </h2>
        <p className="bold-ds-text" data-free>
          {endsFor(driver.usedBy)} Browsers stay as they are.
        </p>
        <p className="bold-ds-text" data-free role={problem ? 'alert' : undefined}>
          {problem ??
            'You can set it up again at any time. Desktops then stay off until you switch them on.'}
        </p>
        <div className="bold-ds-acts">
          <button type="button" className="btn ghost" onClick={onClose}>
            Keep it
          </button>
          <button className="btn primary" disabled={busy}>
            {busy ? 'Removing…' : 'Remove'}
          </button>
        </div>
      </form>
    </Frame>
  )
}
