import type { CodeAsk } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { closedWords, KIND_NAME } from '../code/ask-model.ts'
import { AskCard } from '../code/AskCard.tsx'
import { useAsks } from '../code/asks-queries.ts'
import { readFolders } from '../code/code-api.ts'
import { codeLink } from '../code/code-links.ts'
import { FOLDERS } from '../code/code-queries.ts'
import { exactly } from '../code/code-words.ts'
import { PinCard } from '../room/PinCards.tsx'

export interface CodeNeeds {
  open: readonly CodeAsk[]
  /** A push or pull that was allowed here: how it goes and how it ended. */
  after: readonly CodeAsk[]
  /** Both. */
  shown: readonly CodeAsk[]
  allowed: (id: string) => void
}
/** What the panel shows of Code. It is kept above the list, so that it lasts when nothing else waits in Code. */
export function useCodeNeeds(open: readonly CodeAsk[]): CodeNeeds {
  const known = useAsks().data?.asks ?? []
  const [ids, setIds] = useState<readonly string[]>([])
  const after = known.filter((ask) => ids.includes(ask.id) && ask.state !== 'open')
  const allowed = (id: string) => setIds((all) => [...all, id])
  return { open, after, shown: [...open, ...after], allowed }
}

/** What waits in Code (RT.U4-8), as one of the groups of the panel: the same card as there. */
export function NeedsAsks({ code: { open, after, shown, allowed } }: { code: CodeNeeds }) {
  const folders = useQuery({
    ...{ queryKey: FOLDERS, queryFn: ({ signal }) => readFolders(signal) },
    ...{ enabled: shown.length > 0, retry: false },
  }).data
  const nameOf = (ref: string) => folders?.find((one) => one.ref === ref)?.name
  const first = shown[0]
  if (!first) return null
  return (
    <section className="bold-needs-section" aria-label="Code">
      <div className="bold-needs-head">
        <b>Code</b>
        <Link className="btn sm ghost" to={codeLink(first.folder)}>
          Open Code
        </Link>
      </div>
      {after.map((ask) => (
        <p key={ask.id} className="bold-needs-after" role="status">
          {KIND_NAME[ask.kind]} in <code>{exactly(nameOf(ask.folder) ?? ask.folder)}</code>:{' '}
          {closedWords(ask)}
        </p>
      ))}
      {open.length > 0 && (
        <div className="bold-needs-slot bold-needs-fallback bold-needs-cards" data-protected="flex">
          {open.map((ask) => (
            <PinCard
              key={ask.id}
              pinKey={`ask:${ask.id}`}
              since={ask.at}
              label={`${KIND_NAME[ask.kind]} from Code`}
              // The card and the question in it are one request: they wait and turn grey together.
              place={`code-ask:${ask.id}`}
            >
              <div className="bold-request-head">
                <b>{KIND_NAME[ask.kind]} needs your approval</b>
              </div>
              <span>You started it from Code.</span>
              <AskCard
                ask={ask}
                folderName={nameOf(ask.folder)}
                onAnswered={(choice) => {
                  if (choice === 'allow' && ask.kind !== 'command') allowed(ask.id)
                }}
              />
            </PinCard>
          ))}
        </div>
      )}
    </section>
  )
}
