import type { Suggestion } from '@score/contract'
import { useId, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { useMediaQuery } from '../../data/use-media.ts'
import { unseen } from '../code/code-words.ts'
import { requestPlace } from '../room/press-guard.ts'
import { settingProblem } from '../setting-problem.ts'
import { doneWords, pressWords, wholeOf } from './brief-words.ts'
import { pressSuggestion } from './looking-queries.ts'
import { SuggestionMenu } from './SuggestionMenu.tsx'
import { WhereRead } from './WhereRead.tsx'

export interface Settled {
  id: string
  title: string
  /** What came of it. */
  text: string
  link: string | null
  /** Where the row stood. */
  index: number
}

/** One suggestion: what, why, where it was read, and a button that says what it does. */
export function SuggestionRow({
  suggestion,
  nameOf,
  onSettled,
}: {
  suggestion: Suggestion
  nameOf: (agentId: string) => string
  onSettled: (settled: Omit<Settled, 'index'>) => void
}) {
  const ids = useId()
  const { id, action, digest, outside, source } = suggestion
  const phone = useMediaQuery('(max-width: 600px)')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const title = unseen(suggestion.title)
  // Words from outside are in it: nobody says yes to a text they haven't had before them.
  const first = outside && !open
  async function press(yes: boolean) {
    if (busy) return
    if (yes && first) return setOpen(true)
    setBusy(true)
    setProblem(null)
    try {
      const { link } = await pressSuggestion(
        id,
        yes ? { do: 'go', ...(open && digest ? { seen: digest } : {}) } : { do: 'not_now' },
      )
      const text =
        yes && action ? doneWords(action, nameOf) : 'Gone. It stays away until its source changes.'
      onSettled({ id, title, text, link })
    } catch (error) {
      const { text } = settingProblem(error, 'This suggestion is gone.')
      const code = error instanceof ApiError ? error.code : null
      // It was about something that isn't so any more: there it can be seen as it is now.
      if (code === 'changed') return onSettled({ id, title, text, link: source.link })
      if (code === 'gone' || code === 'not_found') return onSettled({ id, title, text, link: null })
      if (code === 'not_seen') setOpen(true)
      setProblem(text)
      setBusy(false)
    }
  }
  const others: { label: string; go: () => void; expanded?: boolean }[] = [
    ...(action && !first
      ? [{ label: open ? 'Hide the text' : 'Read it', go: () => setOpen(!open), expanded: open }]
      : []),
    { label: 'Not now', go: () => void press(false) },
  ]
  return (
    <li className="bold-brief-row bold-suggestion" aria-labelledby={`${ids}-title`}>
      <span className="bold-brief-mark" aria-hidden="true">
        <SparkIcon />
      </span>
      <div className="bold-brief-text">
        <b id={`${ids}-title`}>{title}</b>
        <span className="bold-brief-why">
          {unseen(suggestion.why)}{' '}
          <span className="bold-brief-source">
            From <WhereRead link={source.link}>{unseen(source.label)}</WhereRead>
          </span>
        </span>
      </div>
      <div className="bold-brief-do" ref={requestPlace(`suggestion:${id}`)}>
        {action && (
          <button
            type="button"
            className="btn sm primary"
            aria-describedby={`${ids}-title`}
            aria-expanded={first ? false : undefined}
            aria-disabled={busy || undefined}
            onClick={() => void press(true)}
          >
            {pressWords(action, nameOf)}
            {first && '…'}
          </button>
        )}
        {action && phone ? (
          <SuggestionMenu title={title} items={others} />
        ) : (
          others.map(({ label, go, expanded }) => (
            <button
              key={expanded === undefined ? 'no' : 'read'}
              type="button"
              className="btn sm ghost"
              aria-describedby={`${ids}-title`}
              aria-expanded={expanded}
              aria-disabled={(expanded === undefined && busy) || undefined}
              onClick={go}
            >
              {label}
            </button>
          ))
        )}
      </div>
      {open && action && (
        <div className="bold-brief-whole">
          {outside && (
            <p>
              This holds words from the web, mail or other people. Read it, then press “
              {pressWords(action, nameOf)}”.
            </p>
          )}
          <dl tabIndex={0} aria-label="All that is used">
            {wholeOf(action, nameOf).map(([label, text]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {problem && (
        <p className="bold-home-error bold-brief-problem" role="alert">
          {problem}
        </p>
      )}
    </li>
  )
}

function SparkIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <path
        d="M8 1.8 9.6 6.4 14.2 8 9.6 9.6 8 14.2 6.4 9.6 1.8 8l4.6-1.6z"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  )
}
