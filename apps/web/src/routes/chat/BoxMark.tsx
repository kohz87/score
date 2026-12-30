import type { ReactNode } from 'react'
import type { ToolPart } from './message-item-types.ts'
import './box-mark.css'

/** At a command that ran in the closed box of its turn (decision 266), and at a folded run of them. */
export function BoxMark({ children }: { children: ReactNode }) {
  return (
    <span className="chat-box-mark">
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M8 1.8 13.5 4.8V11.2L8 14.2 2.5 11.2V4.8Z M2.5 4.8 8 7.8 13.5 4.8 M8 7.8V14.2" />
      </svg>
      <span>{children}</span>
    </span>
  )
}

/** "3 commands in the box"; on a phone "3 in the box". Nothing where none ran in one. */
export function BoxCount({ steps }: { steps: readonly ToolPart[] }) {
  const count = steps.filter(({ inBox }) => inBox).length
  if (count === 0) return null
  return (
    <BoxMark>
      {count} <span className="chat-box-noun">{count === 1 ? 'command' : 'commands'} </span>in the
      box
    </BoxMark>
  )
}
