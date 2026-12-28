import type { LongWorkSettings } from '@score/contract'
import { useId, type ReactNode } from 'react'
import { Frame } from '../shared-browser/SharedBrowserDialog.tsx'
import type { RulesNow } from './long-work-model.ts'
import type { LongWorkActs } from './long-work-queries.ts'

export interface LongWindowProps {
  agentId: string
  name: string
  now: LongWorkSettings
  rules: RulesNow
  acts: LongWorkActs
  phone: boolean
  onClose: () => void
}

/** A window that is only read, or acts without a password. */
export function ReadWindow({
  title,
  wide = false,
  onClose,
  children,
}: {
  title: string
  wide?: boolean
  onClose: () => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <Frame labelledBy={id} wide={wide} onClose={onClose}>
      <div className="bold-lw-window">
        <div className="bold-lw-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="btn ghost sm" onClick={onClose}>
            Close
          </button>
        </div>
        {children}
      </div>
    </Frame>
  )
}
