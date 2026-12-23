import type { AgentSummary, CodeComment } from '@score/contract'
import { useState } from 'react'
import { agentDisplayName } from '../bold-agents.ts'
import { nameOf, placeOf, written } from './code-words.ts'

const SHOWN = 20

/** What a reviewer wrote about a line and nobody has marked as done. */
export function FindingList({
  found,
  agents,
  named = false,
  onOpen,
}: {
  found: readonly CodeComment[]
  agents: readonly AgentSummary[]
  /** Where they stand under no review: with the one who wrote it. */
  named?: boolean
  onOpen: (path: string, line: number) => void
}) {
  const [all, setAll] = useState(false)
  const shown = all ? found : found.slice(0, SHOWN)
  return (
    <>
      <ul aria-label="Findings">
        {shown.map(({ id, by, path, line, place, text }) => {
          const agent = named && agents.find((one) => one.id === by.id)
          return (
            <li key={id} className="code-finding">
              <button
                type="button"
                className="code-path"
                disabled={place === 'gone'}
                title={written(path)}
                onClick={() => onOpen(path, line)}
              >
                {written(nameOf(path))}{' '}
                <span className="code-quiet">{placeOf({ line, place })}</span>
              </button>
              <p className="code-finding-text">{text}</p>
              {named && <p className="code-quiet">{agent ? agentDisplayName(agent) : by.name}</p>}
            </li>
          )
        })}
      </ul>
      {found.length > shown.length && (
        <button type="button" className="code-pill" onClick={() => setAll(true)}>
          Show {found.length - shown.length} more
        </button>
      )}
    </>
  )
}
