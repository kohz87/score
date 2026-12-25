import type { HomeLooking, LookingSettings } from '@score/contract'
import { useId, useRef, useState } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { useLookingChoices } from '../home/looking-queries.ts'
import { LookFields } from './LookFields.tsx'
import { hereZone, startWith, whatItWillDo, whyNot } from './looking-words.ts'
import { useSaves } from './use-saves.ts'

/** Looking around by itself. Switching it on first says what it will read, how often and for how much; only "Turn on" counts. */
export function LookAroundCard({
  name,
  looking,
  again,
}: {
  name: string
  looking: HomeLooking
  again: () => Promise<void>
}) {
  const ids = useId()
  const sw = useRef<HTMLInputElement>(null)
  const { agentId, look: saved, usedToday, problem: held } = looking
  const saves = useSaves(saved, (look) => ({ agentId, look }), again)
  const look = saves.shown
  const [starting, setStarting] = useState(false)
  /** What the person changed before "Turn on". */
  const [changed, setChanged] = useState<LookingSettings | null>(null)
  // A choice that can't be kept: it stands here until it can.
  const [open, setOpen] = useState<LookingSettings | null>(null)
  const choices = useLookingChoices(agentId, starting || look.on)
  const draft = choices.data ? (changed ?? startWith(saved, choices.data)) : null
  const no = draft && choices.data ? whyNot(draft, choices.data) : null
  const wrong = open && choices.data ? whyNot(open, choices.data) : null
  const back = () => {
    setStarting(false)
    setChanged(null)
    sw.current?.focus()
  }
  function change(next: LookingSettings) {
    if (choices.data && whyNot(next, choices.data) !== null) return setOpen(next)
    setOpen(null)
    saves.save({ ...next, timezone: hereZone() })
  }
  return (
    <section
      className="card setrows bold-looking"
      data-protected="flex"
      aria-labelledby={`${ids}-title`}
    >
      <label className="setrow">
        <span className="setrow-text">
          <h2 id={`${ids}-title`}>Look around by itself</h2>
          <span className="small muted">
            It reads and suggests. While looking around it changes and sends nothing.
          </span>
        </span>
        <input
          ref={sw}
          type="checkbox"
          className="setswitch"
          checked={look.on || starting}
          onChange={({ target: { checked } }) => {
            if (checked) return setStarting(true)
            if (starting) return back()
            setOpen(null)
            saves.save({ ...saved, on: false })
          }}
        />
      </label>
      {(starting || look.on) && choices.isPending && (
        <p className="small muted" role="status">
          Asking your connections for their models…
        </p>
      )}
      {(starting || look.on) && choices.isError && (
        <LoadProblem
          error={choices.error}
          what="what it can look at"
          onRetry={() => void choices.refetch()}
        />
      )}
      {starting && draft && choices.data && (
        <>
          <LookFields look={draft} choices={choices.data} usedToday={null} onChange={setChanged} />
          <div className="bold-looking-start">
            {no ? (
              <p role="alert">{no}</p>
            ) : (
              <p role="status">{whatItWillDo(name, draft, choices.data)}</p>
            )}
            <div className="row wrap">
              <button
                type="button"
                className="btn primary"
                disabled={no !== null || saves.busy}
                onClick={() => saves.save(draft, back)}
              >
                {saves.busy ? 'Turning on…' : 'Turn on'}
              </button>
              <button type="button" className="btn ghost" onClick={back}>
                Cancel
              </button>
            </div>
          </div>
        </>
      )}
      {!starting && look.on && choices.data && (
        <LookFields
          look={open ?? look}
          choices={choices.data}
          usedToday={usedToday}
          onChange={change}
        />
      )}
      {wrong && <p role="alert">{wrong} Not saved yet.</p>}
      {held && look.on && !starting && <p role="status">{held}</p>}
      {saves.problem && <p role="alert">{saves.problem}</p>}
      <p role="status" className="small muted">
        {saves.notice}
      </p>
    </section>
  )
}
