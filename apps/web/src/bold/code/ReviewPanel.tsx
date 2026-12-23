import type { AgentSummary, CodeComment, CodeReview, GitState } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { newId } from '../../data/ids.ts'
import { timeAgo } from '../../routes/knowledge/knowledge-paths.ts'
import { agentDisplayName, agentNameColor } from '../bold-agents.ts'
import { boldOneToOneLink } from '../bold-links.ts'
import { askReview } from './code-git-api.ts'
import { remember, remembered } from './code-links.ts'
import { inFolder, useAllComments, useReviews } from './code-queries.ts'
import { sentenceOf, written } from './code-words.ts'
import { baseOf, findingsUnder, reviewedAgo, reviewerOf } from './git-model.ts'
import { FindingList } from './FindingList.tsx'

const SHOWN = 10
const STATE = {
  asked: 'was asked for a review, and hasn’t begun',
  reading: 'is reading the changes',
  answered: 'reviewed',
  failed: 'was asked for a review, and didn’t finish it',
} as const

/** The reviews of this folder: asking for one, how it goes, and what it found, at its lines. */
export function ReviewPanel({
  folder,
  git,
  reading,
  agents,
  receivers,
  onOpen,
}: {
  /** The folder's ref. */
  folder: string
  git: GitState
  reading: boolean
  agents: readonly AgentSummary[]
  /** Only those that can read this folder. */
  receivers: readonly AgentSummary[]
  onOpen: (path: string, line: number) => void
}) {
  const reviews = useReviews(folder)
  const list = (reviews.data ?? []).slice(0, SHOWN)
  const answered = reviews.data?.some(({ state }) => state === 'answered') ?? false
  const comments = useAllComments(folder, answered)
  const { under, rest } = findingsUnder(list, comments.data ?? [])
  return (
    <div className="code-side-in" data-waits={reading || undefined} aria-busy={reading}>
      <AskReview {...{ folder, git, receivers, waits: reading }} />
      <section className="card code-card" aria-label="Reviews">
        <h3>Reviews</h3>
        {reviews.isError && (
          <LoadProblem
            error={reviews.error}
            what="the reviews of this folder"
            onRetry={() => void reviews.refetch()}
          />
        )}
        {reviews.isPending && <p role="status">Loading…</p>}
        {reviews.data && list.length === 0 && <p>Nobody was asked for a review here yet.</p>}
        <ul>
          {list.map((review) => (
            <OneReview
              key={review.id}
              review={review}
              git={git}
              agent={agents.find(({ id }) => id === review.reviewer)}
              found={comments.data && under.get(review.id)!}
              {...{ agents, onOpen }}
            />
          ))}
        </ul>
      </section>
      {comments.isError && (
        <LoadProblem
          error={comments.error}
          what="what the reviewers found"
          onRetry={() => void comments.refetch()}
        />
      )}
      {rest.length > 0 && (
        <section className="card code-card" aria-label="Older findings">
          <h3>
            Older findings <span className="code-quiet">{rest.length}</span>
          </h3>
          <FindingList {...{ found: rest, agents, onOpen }} named />
        </section>
      )}
    </div>
  )
}

function AskReview({
  folder,
  git,
  receivers,
  waits,
}: {
  folder: string
  git: GitState
  receivers: readonly AgentSummary[]
  waits: boolean
}) {
  const client = useQueryClient()
  const { branch, head } = git
  const [chosen, setChosen] = useState<string | null>(null)
  const [against, setAgainst] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const sent = useRef({ what: '', id: '' })
  const reviewer = reviewerOf(receivers, chosen ?? remembered(`reviewer.${folder}`))
  const others = git.branches.filter((one) => one !== branch)
  const base = against !== null && others.includes(against) ? against : baseOf(git)
  const why =
    receivers.length === 0
      ? 'No agent can read this folder, so nobody can review it.'
      : head === null
        ? 'Nothing was committed yet, so there is nothing to review.'
        : branch === null
          ? 'No branch is checked out, so there is nothing to compare.'
          : base === null
            ? 'There is only one branch. A review compares a branch with another one: make a new branch for your changes.'
            : null
  async function ask() {
    if (busy || waits || !reviewer || branch === null || head === null || base === null) return
    setBusy(true)
    setProblem(null)
    const body = { branch, base, commitId: head, reviewer: reviewer.id }
    const what = JSON.stringify(body)
    // The same review again, when its answer got lost, is one review.
    if (sent.current.what !== what) sent.current = { what, id: newId() }
    try {
      await askReview(folder, body, sent.current.id)
      sent.current = { what: '', id: '' }
      remember(`reviewer.${folder}`, reviewer.id)
      await client.invalidateQueries({ queryKey: inFolder(folder, 'reviews') })
    } catch (error) {
      setProblem(sentenceOf(error, 'The review wasn’t asked for. Try again.'))
      void client.invalidateQueries({ queryKey: inFolder(folder, 'git') })
    }
    setBusy(false)
  }
  return (
    <section className="card code-card" aria-label="Ask for a review">
      <h3>Ask for a review</h3>
      {why !== null ? (
        <p>{why}</p>
      ) : (
        <>
          <p>
            What was committed on this branch goes to the reviewer’s chat, compared with another.
          </p>
          <dl className="code-review-what">
            <dt>Branch</dt>
            <dd>
              <code>{written(branch!)}</code>
            </dd>
            <dt>Against</dt>
            <dd>
              <select
                className="code-select"
                aria-label="Compare with"
                value={base!}
                onChange={(event) => setAgainst(event.target.value)}
              >
                {others.map((one) => (
                  <option key={one} value={one}>
                    {written(one)}
                  </option>
                ))}
              </select>
            </dd>
            {receivers.length > 1 && (
              <>
                <dt>Reviewer</dt>
                <dd>
                  <select
                    className="code-select"
                    aria-label="Reviewer"
                    value={reviewer!.id}
                    onChange={(event) => setChosen(event.target.value)}
                  >
                    {receivers.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agentDisplayName(agent)}
                      </option>
                    ))}
                  </select>
                </dd>
              </>
            )}
          </dl>
          {problem && <p role="alert">{problem}</p>}
          <div className="code-commit-row">
            <button
              type="button"
              className="code-pill"
              data-first
              aria-disabled={busy || waits || undefined}
              onClick={() => void ask()}
            >
              {busy ? 'Asking…' : `Ask ${agentDisplayName(reviewer!)}`}
            </button>
          </div>
        </>
      )}
    </section>
  )
}

function OneReview({
  review,
  git,
  agent,
  found,
  agents,
  onOpen,
}: {
  review: CodeReview
  git: GitState
  agent: AgentSummary | undefined
  /** Undefined until the comments were read. */
  found: readonly CodeComment[] | undefined
  agents: readonly AgentSummary[]
  onOpen: (path: string, line: number) => void
}) {
  const { state, branch, base, commitId, reviewer, at } = review
  const ago = reviewedAgo(review, git)
  return (
    <li className="code-review">
      <p>
        {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}{' '}
        <b style={agent && { color: agentNameColor(agent) }}>
          {agent ? agentDisplayName(agent) : reviewer}
        </b>{' '}
        {STATE[state]}
      </p>
      <p className="code-quiet">
        <code>{written(branch)}</code> against <code>{written(base)}</code>
      </p>
      <p className="code-quiet">
        at <code>{commitId.slice(0, 7)}</code>
        {ago && `, ${ago}`} · {timeAgo(at)}
      </p>
      {agent && (
        <Link className="link" to={boldOneToOneLink(reviewer)}>
          Open the chat
        </Link>
      )}
      {state === 'answered' && found?.length === 0 && (
        <p>Nothing is open at a line. The whole answer is in the reviewer’s chat.</p>
      )}
      {found && found.length > 0 && <FindingList {...{ found, agents, onOpen }} />}
    </li>
  )
}
