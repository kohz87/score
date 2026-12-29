import type { AgentSummary, GoalOldCopy } from '@score/contract'
import type { ReactNode } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'

// Small pieces that the card, the strip and the tree share.

export function GoalGlyph({ id, agents }: { id: string; agents: readonly AgentSummary[] }) {
  const agent = agents.find((one) => one.id === id)
  return agent ? <AgentGlyph agent={agent} size="sm" bare decorative /> : null
}

export const Chevron = () => (
  <svg className="goal-chevron" width="8" height="12" viewBox="0 0 8 12" aria-hidden="true">
    <path d="M2 2 L6 6 L2 10" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>
)

export function Tick({
  on,
  onChange,
  children,
}: {
  on: boolean
  onChange: (on: boolean) => void
  children: ReactNode
}) {
  return (
    <label className="goal-tick">
      <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  )
}

const number = new Intl.NumberFormat('en')
const files = (n: number) => `${number.format(n)} ${n === 1 ? 'file' : 'files'}`
/** Folders and files with how many there are of each; `more`: beside these. */
export const PlaceList = ({
  first,
  more,
}: Pick<GoalOldCopy, 'more'> & { first: GoalOldCopy['kept'] }) => (
  <ul className="goal-kept">
    {first.map(({ name, count }) => (
      <li key={name}>
        <span>{name}</span>
        <span>{files(count)}</span>
      </li>
    ))}
    {more.places > 0 && (
      <li>
        <span>{number.format(more.places)} more</span>
        <span>{files(more.files)}</span>
      </li>
    )}
  </ul>
)

/** One of a few: radio buttons, so the arrow keys move between them. */
export function Choice<T extends string>({
  name,
  label,
  options,
  value,
  onChange,
}: {
  name: string
  label: string
  options: readonly (readonly [T, string])[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="goal-seg" role="radiogroup" aria-label={label}>
      {options.map(([key, words]) => (
        <label key={key} className={key === value ? 'on' : undefined}>
          <input
            type="radio"
            className="bold-sr-only"
            name={name}
            checked={key === value}
            onChange={() => onChange(key)}
          />
          {words}
        </label>
      ))}
    </div>
  )
}

/** A row that opens under itself. */
export function Fold({
  label,
  summary,
  open,
  onToggle,
  children,
}: {
  label: string
  /** What is set, while it is closed. */
  summary: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div className="goal-fold">
      <button type="button" className="goal-fold-head" aria-expanded={open} onClick={onToggle}>
        <span className="goal-fold-label">{label}</span>
        <span className="goal-fold-set">{open ? '' : summary}</span>
        <Chevron />
      </button>
      {open && <div className="goal-fold-body">{children}</div>}
    </div>
  )
}
