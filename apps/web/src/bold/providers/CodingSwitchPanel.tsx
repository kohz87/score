import { CODING_AT_ONCE_MAX, type CodingSwitch } from '@score/contract'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { useCodingSwitches } from './sign-in-queries.ts'
import { SWITCH_WORDS } from './switch-model.ts'
import './coding-switch.css'

/**
 * The switch of a coding program that uses the person's own sign-in and plan (RT.CC-1). It is on until
 * somebody turns it off, which counts at once; on again takes the security password (RT.CC-5).
 */
export function CodingSwitchPanel({ program }: { program: CodingSwitch }) {
  const { runtime, on, atOnce } = program
  const { label, about } = SWITCH_WORDS[runtime]
  const { change } = useCodingSwitches()
  const form = useSecretForm('This can’t be changed on this Score.')
  const [asking, setAsking] = useState(false)
  const panel = useRef<HTMLFormElement>(null)
  const box = useRef<HTMLInputElement>(null)
  const id = useId()
  useEffect(() => {
    if (asking) panel.current?.querySelector<HTMLInputElement>('input[type="password"]')?.focus()
  }, [asking])

  const send = (patch: Parameters<typeof change>[1]) =>
    void form.send(
      () => change(runtime, patch),
      () => {
        setAsking(false)
        box.current?.focus()
      },
    )
  function submit(event: FormEvent) {
    event.preventDefault()
    if (asking && form.password !== '' && !form.busy) send({ on: true, password: form.password })
  }
  return (
    <form
      ref={panel}
      className="bold-coding-switch"
      data-protected="block"
      aria-label={`Use ${label} on this computer`}
      autoComplete="off"
      onSubmit={submit}
    >
      <label className="check">
        <input
          ref={box}
          type="checkbox"
          role="switch"
          checked={on}
          disabled={form.busy}
          aria-describedby={id}
          onChange={() => {
            form.setProblem(null)
            if (on) send({ on: false })
            else setAsking(!asking)
          }}
        />
        Use {label} on this computer
      </label>
      <p className="small muted" id={id}>
        {on ? about : `Score doesn’t start it while this is off. ${about}`}
      </p>
      {asking && !on && (
        <>
          <PasswordField {...form.field} />
          <div className="row wrap">
            <button className="btn primary" disabled={form.password === '' || form.busy}>
              {form.busy ? 'Turning on…' : 'Turn on'}
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={form.busy}
              onClick={() => {
                form.setProblem(null)
                setAsking(false)
                box.current?.focus()
              }}
            >
              Not now
            </button>
          </div>
        </>
      )}
      {on && (
        <label className="bold-coding-at-once small">
          <span>Turns at once, all its agents together</span>
          <select
            className="field"
            value={atOnce}
            disabled={form.busy}
            onChange={(event) => send({ atOnce: Number(event.target.value) })}
          >
            {Array.from({ length: CODING_AT_ONCE_MAX }, (_, index) => (
              <option key={index} value={index + 1}>
                {index + 1}
              </option>
            ))}
          </select>
        </label>
      )}
      <SettingRefusal problem={form.problem} />
    </form>
  )
}
