import { isPhone, type SandboxStatus } from '@score/contract'
import { useState } from 'react'
import { useMediaQuery } from '../../data/use-media.ts'
import { DesktopRemoval } from './DesktopRemoval.tsx'
import { DesktopSetup } from './DesktopSetup.tsx'
import { useDriver } from './driver-queries.ts'
import { namesOf, OPENS, programOf, SAYS, sizeOf } from './setup-words.ts'
import './desktop-setup.css'

/** Settings › Computer: the program that operates the Linux desktops, set up and removed for all agents at once. */
export function DesktopRow({ desktop }: { desktop: SandboxStatus['desktop'] | undefined }) {
  const driver = useDriver().data
  const small = useMediaQuery('(max-width: 860px)')
  const [open, setOpen] = useState<'setup' | 'remove' | null>(null)
  if (!driver) return null
  const phone = small || isPhone(navigator.userAgent)
  const { state, usedBy } = driver
  const missing = state === 'ready' && desktop?.ready === false ? desktop.reason : null
  const uses =
    usedBy.length === 0
      ? 'No agent uses it.'
      : `${namesOf(usedBy)} ${usedBy.length === 1 ? 'uses' : 'use'} it.`
  const says = {
    not_set_up: `Not set up yet. It needs Cua Driver, ${sizeOf(driver)}.`,
    downloading: 'Downloading Cua Driver…',
    failed: `${SAYS.failed}. ${driver.short ?? ''}`,
    ready: `${programOf(driver)}, ${sizeOf(driver)}. ${missing ?? uses}`,
  }[state]
  const elsewhere = {
    not_set_up: ' Set it up on a computer.',
    downloading: '',
    failed: ' Set it up on a computer.',
    ready: ' Remove it on a computer.',
  }[state]
  const bad = state === 'failed' || missing !== null
  return (
    <li className="bold-ds-setting">
      <span>
        <b>Desktops of your agents</b>
        <span className={bad ? 'small bold-ds-bad' : 'small muted'} role="status">
          {says}
          {phone && elsewhere}
        </span>
      </span>
      {!phone && (
        <button
          type="button"
          className="btn sm"
          aria-haspopup="dialog"
          onClick={() => setOpen(state === 'ready' ? 'remove' : 'setup')}
        >
          {state === 'ready' ? 'Remove' : OPENS[state]}
        </button>
      )}
      {open === 'setup' && <DesktopSetup driver={driver} onClose={() => setOpen(null)} />}
      {open === 'remove' && <DesktopRemoval driver={driver} onClose={() => setOpen(null)} />}
    </li>
  )
}
