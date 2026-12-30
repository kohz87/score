import { isPhone } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useMediaQuery } from '../../data/use-media.ts'
import { Fail } from '../agent-more/MoreCard.tsx'
import { sandboxStatusQuery } from '../agent-page/place-queries.ts'
import { DesktopSetup } from '../desktop-setup/DesktopSetup.tsx'
import { useDriver } from '../desktop-setup/driver-queries.ts'
import { OPENS, SAYS } from '../desktop-setup/setup-words.ts'
import { ReadWindow } from '../long-work/ReadWindow.tsx'

export type Kind = 'browser' | 'desktop'
const LABEL = { browser: 'Browser', desktop: 'Desktop' } as const
const WHAT = {
  browser: 'A locked browser of its own, for web apps.',
  desktop: 'A Linux desktop in a box of its own, for any program.',
} as const
export const ONE_OF_TWO = 'One of the two at a time: turning one on turns the other off.'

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
  const driver = useDriver()
  const desktop = useQuery(sandboxStatusQuery).data?.desktop
  // Why none can start here though what operates it is there, or nobody can say whether it is.
  const noDesktop =
    desktop?.ready === false && !driver.isPending
      ? (desktop.reason ?? 'It can’t start on this computer.')
      : null
  const toDo = driver.data && driver.data.state !== 'ready' ? driver.data.state : null
  const small = useMediaQuery('(max-width: 860px)')
  const elsewhere = phone || small || isPhone(navigator.userAgent)
  const [setsUp, setSetsUp] = useState(false)
  const line = useRef<HTMLDivElement>(null)
  const returns = useRef(false)
  useEffect(() => {
    if (setsUp) returns.current = true
    // The button that opened the window may be a switch by now, and one that is changing can't have the focus.
    else if (returns.current && !busy && document.activeElement === document.body)
      line.current?.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true })
  }, [setsUp, busy])
  const close = () => setAsked(null)
  const press = (kind: Kind) => {
    onAsk()
    if (on === null) onTurn(kind, close)
    else setAsked({ from: on, to: on === kind ? null : kind })
  }
  const row = (kind: Kind) => {
    const isDesktop = kind === 'desktop'
    const missing = isDesktop ? toDo : null
    const cannot = isDesktop && !missing ? noDesktop : null
    return (
      <div className="bold-cs-part" ref={isDesktop ? line : undefined}>
        {phone || (missing && elsewhere) ? (
          <p className="bold-cs-phone">
            <b>{LABEL[kind]}</b>{' '}
            <span>{missing ? SAYS[missing] : disabled ? '' : on === kind ? 'On' : 'Off'}</span>
          </p>
        ) : missing ? (
          <div className="bold-ds-line">
            <b>{LABEL[kind]}</b>
            <span role="status" data-bad={missing === 'failed' || undefined}>
              {SAYS[missing]}
            </span>
            <button
              type="button"
              className="btn sm"
              aria-haspopup="dialog"
              aria-describedby={`${id}-${kind}`}
              onClick={() => setSetsUp(true)}
            >
              {OPENS[missing]}
            </button>
          </div>
        ) : (
          <label className="bold-lw-row" data-waits={(isDesktop && driver.isPending) || undefined}>
            <b>{LABEL[kind]}</b>
            <input
              type="checkbox"
              role="switch"
              className="bold-lw-switch"
              checked={on === kind}
              disabled={disabled || busy || (cannot !== null && on !== kind)}
              aria-describedby={`${id}-${kind}`}
              onChange={() => {
                returns.current = false
                press(kind)
              }}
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
      {setsUp && driver.data && (
        <DesktopSetup
          driver={driver.data}
          onClose={() => setSetsUp(false)}
          turnOn={{
            name,
            press: () => {
              setSetsUp(false)
              if (on !== 'desktop') press('desktop')
            },
          }}
        />
      )}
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
