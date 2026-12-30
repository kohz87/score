import type { LinuxDesktopDriver } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { PasswordField } from '../PasswordField.tsx'
import { settingProblem } from '../setting-problem.ts'
import { Frame } from '../shared-browser/SharedBrowserDialog.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { driverQuery, fetchDriver, removeDriver } from './driver-queries.ts'
import { megabytes, programOf, sizeOf } from './setup-words.ts'
import './desktop-setup.css'

const GONE = 'This Score has no Linux desktops.'
const TITLES: Record<LinuxDesktopDriver['state'], string> = {
  not_set_up: 'Set up the desktop?',
  downloading: 'Setting up the desktop',
  failed: 'The desktop couldn’t be set up',
  ready: 'The desktop is ready',
}
const TEXTS: Record<Exclude<LinuxDesktopDriver['state'], 'failed'>, string> = {
  not_set_up:
    'Score downloads the program that lets an agent use the mouse and keyboard of its own desktop. Once, for all agents.',
  downloading:
    'Score downloads the program, checks that it is the expected file and puts it in place.',
  ready:
    'The file was checked and is in place. Every agent can have a desktop now, each with its own switch.',
}

/** Gets the program that operates a desktop: what it is, the password, how far it is. One size whatever it says, so that nothing moves. */
export function DesktopSetup({
  driver,
  turnOn,
  onClose,
}: {
  driver: LinuxDesktopDriver
  /** On an agent's page: its own switch. */
  turnOn?: { name: string; press: () => void }
  onClose: () => void
}) {
  const id = useId()
  const client = useQueryClient()
  const form = useSecretForm(GONE)
  const [stopping, setStopping] = useState(false)
  const [notStopped, setNotStopped] = useState<string | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const { state } = driver
  // What had the focus is gone with the last state, and a button that can't be pressed any more loses it after a refusal.
  useEffect(() => {
    const field = title.current?.closest('dialog')?.querySelector('input')
    ;(field ?? title.current)?.focus({ preventScroll: true })
  }, [state, form.problem])
  const keep = (now: LinuxDesktopDriver) => client.setQueryData(driverQuery.queryKey, now)
  const asks = state === 'not_set_up' || state === 'failed'
  const ready = asks && !form.busy && form.password !== ''
  function submit(event: FormEvent) {
    event.preventDefault()
    if (ready) void form.send(() => fetchDriver(form.password), keep)
  }
  async function stop() {
    setStopping(true)
    try {
      keep(await removeDriver())
      onClose()
    } catch (error) {
      setNotStopped(settingProblem(error, GONE).text)
      setStopping(false)
    }
  }
  const wrong =
    (asks ? form.problem?.text : null) ??
    (state === 'downloading' ? notStopped : null) ??
    (state === 'failed' ? driver.reason : null)
  const [got, all] = [megabytes(driver.got), megabytes(driver.bytes)]
  return (
    <Frame labelledBy={id} className="bold-ds-window" onClose={onClose}>
      <form autoComplete="off" onSubmit={submit}>
        <h2 id={id} ref={title} tabIndex={-1}>
          {TITLES[state]}
        </h2>
        <p className="bold-ds-text" role={wrong === null ? undefined : 'alert'}>
          {wrong ?? (state === 'failed' ? '' : TEXTS[state])}
          {form.problem?.setPassword && (
            <>
              {' '}
              <Link className="link" to="/b/settings/security">
                Open Remote access and security
              </Link>
            </>
          )}
        </p>
        <dl className="bold-ds-facts">
          {[
            ['Program', programOf(driver)],
            ['From', 'Its official page on GitHub'],
            ['Size', sizeOf(driver)],
            ['Runs', 'Only inside the desktop’s box'],
          ].map(([what, value]) => (
            <div key={what}>
              <dt>{what}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="bold-ds-small">
          Licences: MIT, parts under MPL-2.0, and code made from an LGPL file.
        </p>
        <div className="bold-ds-slot">
          {asks && <PasswordField {...form.field} />}
          {state === 'downloading' && (
            <>
              <div className="bold-ds-progress">
                <span>Downloading</span>
                <span>
                  {got} of {all} MB
                </span>
              </div>
              <div
                className="bold-ds-track"
                role="progressbar"
                aria-label="Download"
                aria-valuemin={0}
                aria-valuemax={all}
                aria-valuenow={got}
                aria-valuetext={`${got} of ${all} MB`}
              >
                <i style={{ width: `${(driver.got / driver.bytes) * 100}%` }} />
              </div>
              <p className="bold-ds-small">It goes on when you close this window.</p>
            </>
          )}
          {state === 'ready' && (
            <p className="bold-ds-small">You can remove it in Settings, under Computer.</p>
          )}
        </div>
        <div className="bold-ds-acts">
          {state === 'downloading' ? (
            <>
              <button
                type="button"
                className="btn ghost"
                disabled={stopping}
                onClick={() => void stop()}
              >
                {stopping ? 'Stopping…' : 'Stop'}
              </button>
              <button type="button" className="btn primary" onClick={onClose}>
                Close
              </button>
            </>
          ) : state === 'ready' ? (
            <>
              <button
                type="button"
                className={turnOn ? 'btn ghost' : 'btn primary'}
                onClick={onClose}
              >
                Close
              </button>
              {turnOn && (
                <button type="button" className="btn primary" onClick={turnOn.press}>
                  Turn on for {turnOn.name}
                </button>
              )}
            </>
          ) : (
            <>
              <button type="button" className="btn ghost" onClick={onClose}>
                Cancel
              </button>
              <button className="btn primary" disabled={!ready}>
                {form.busy ? 'Starting…' : state === 'failed' ? 'Try again' : 'Download'}
              </button>
            </>
          )}
        </div>
      </form>
    </Frame>
  )
}
