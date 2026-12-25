import type { ChatgptSearchState } from '@score/contract'
import type { ReactNode } from 'react'

const ENGINES = (
  <a className="link" href="#bold-engines-title">
    Engines, on this page
  </a>
)
const MISSING: Record<Exclude<ChatgptSearchState, 'ready'>, ReactNode> = {
  not_installed:
    'Codex isn’t installed on this computer. Install it from OpenAI’s own page for Codex.',
  too_old:
    'The Codex on this computer is too old to search for Score. Update it the way you installed it.',
  cant_limit:
    'Score can’t make sure that this version of Codex only searches, so it doesn’t use it. An update of Codex or of Score may help.',
  signed_out: <>Codex isn’t signed in. Sign in with ChatGPT under {ENGINES}.</>,
  other_sign_in: (
    <>
      Codex is signed in, but not with ChatGPT, so a search could cost money. Type{' '}
      <code>codex logout</code> in a terminal, then sign in with ChatGPT under {ENGINES}.
    </>
  ),
  unknown: 'Codex didn’t say whether it can search.',
}

/**
 * What Codex still needs before it can search on the person's ChatGPT plan. The page may hear by itself that it has it all: then
 * turning it on is still a person's click.
 */
export function ChatgptSearchPanel({
  state,
  checking,
  onCheck,
  onUse,
}: {
  state: ChatgptSearchState
  checking: boolean
  onCheck: () => void
  onUse: () => void
}) {
  return (
    <div className="bold-search-service" role="group" aria-label="Codex for web search">
      {state === 'ready' ? (
        <p role="status">Codex can search now.</p>
      ) : (
        <p data-key-tone="warn" role="status">
          {MISSING[state]}
        </p>
      )}
      <div className="row wrap">
        {state === 'ready' ? (
          <button type="button" className="btn primary" onClick={onUse}>
            Use Codex
          </button>
        ) : (
          <button type="button" className="btn" disabled={checking} onClick={onCheck}>
            {checking ? 'Checking…' : 'Check again'}
          </button>
        )}
      </div>
    </div>
  )
}
