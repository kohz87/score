import { LinuxDesktopDriverSchema } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useId, useState, type ReactNode } from 'react'
import { apiFetch } from '../../data/api.ts'
import { Fail } from '../agent-more/MoreCard.tsx'
import { sandboxStatusQuery } from '../agent-page/place-queries.ts'
import { ReadWindow } from '../long-work/ReadWindow.tsx'

export type Kind = 'browser' | 'desktop'
const LABEL = { browser: 'Browser', desktop: 'Desktop' } as const
const WHAT = {
  browser: 'A locked browser of its own, for web apps.',
  desktop: 'A Linux desktop in a box of its own, for any program. It uses Cua Driver there.',
} as const
export const ONE_OF_TWO = 'One of the two at a time: turning one on turns the other off.'

/** The program that operates a desktop (decision 264). Its set-up isn't on this page yet. */
const driverQuery = {
  queryKey: ['settings', 'linux-desktop-driver'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    LinuxDesktopDriverSchema.parse(await apiFetch('settings/linux-desktop/driver', { signal })),
  retry: false,
}

/** Why no desktop can start on this computer, in a few plain words; null: one can, or nobody knows yet. */
function useNoDesktop(): string | null {
  const desktop = useQuery(sandboxStatusQuery).data?.desktop
  const missing = desktop?.ready === false
  const driver = useQuery({ ...driverQuery, enabled: missing })
  if (!missing || driver.isPending) return null
  if (driver.data?.state === 'not_set_up') return 'Not set up yet.'
  return desktop.reason ?? 'It can’t start on this computer.'
}

/**
 * The two switches of an agent's screen (decision 263), the same for every engine: a browser or a Linux desktop, never both. What is on
 * goes off only after a yes, in a window, so nothing on the page moves.
 */
export function ScreenKinds({
  name,
  on,
  phone = false,
  disabled,
  busy,
  problem,
  ends,
  onTurn,
  onAsk,
  browserNote,
}: {
  name: string
  on: Kind | null
  /** Only told, not changed. */
  phone?: boolean
  disabled: boolean
  busy: boolean
  /** Why the last change didn't go through. */
  problem: string | null
  /** What ends with the one that is on. */
  ends: (kind: Kind) => string
  /** `done`: it went through or it didn't. */
  onTurn: (kind: Kind | null, done: () => void) => void
  onAsk: () => void
  /** Why the browser can't start here. */
  browserNote?: ReactNode
}) {
  const id = useId()
  const [asked, setAsked] = useState<{ to: Kind | null; from: Kind } | null>(null)
  const noDesktop = useNoDesktop()
  const close = () => setAsked(null)
  const press = (kind: Kind) => {
    onAsk()
    if (on === null) onTurn(kind, close)
    else setAsked({ from: on, to: on === kind ? null : kind })
  }
  const row = (kind: Kind) => {
    const cannot = kind === 'desktop' ? noDesktop : null
    return (
      <div className="bold-cs-part">
        {phone ? (
          <p className="bold-cs-phone">
            <b>{LABEL[kind]}</b> <span>{disabled ? '' : on === kind ? 'On' : 'Off'}</span>
          </p>
        ) : (
          <label className="bold-lw-row">
            <b>{LABEL[kind]}</b>
            <input
              type="checkbox"
              role="switch"
              className="bold-lw-switch"
              checked={on === kind}
              disabled={disabled || busy || (cannot !== null && on !== kind)}
              aria-describedby={`${id}-${kind}`}
              onChange={() => press(kind)}
            />
          </label>
        )}
        <p id={`${id}-${kind}`}>
          {WHAT[kind]} {cannot && <b className="bold-cs-cannot">{cannot}</b>}
        </p>
        {kind === 'browser' && browserNote}
      </div>
    )
  }
  const from = asked && LABEL[asked.from].toLowerCase()
  const to = asked?.to && LABEL[asked.to].toLowerCase()
  return (
    <>
      {row('browser')}
      {row('desktop')}
      {problem && !asked && <Fail>{problem}</Fail>}
      {asked && (
        <ReadWindow
          title={to ? `Give ${name} a ${to} instead?` : `Turn off ${name}’s ${from}?`}
          onClose={close}
        >
          <p>
            {to && `Only one can be on. `}
            {ends(asked.from)}
          </p>
          {problem && <p role="alert">{problem}</p>}
          <div className="bold-lw-acts">
            <button type="button" className="btn ghost" onClick={close}>
              {to ? `Keep the ${from}` : 'Keep it on'}
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => onTurn(asked.to, close)}
            >
              {to ? (busy ? 'Changing…' : `Use the ${to}`) : busy ? 'Turning off…' : 'Turn off'}
            </button>
          </div>
        </ReadWindow>
      )}
    </>
  )
}
