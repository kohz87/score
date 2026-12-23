import type { AgentSummary, CodeComment, GitLogEntry } from '@score/contract'
import { CODE_LOG_MAX } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { newId } from '../../data/ids.ts'
import { agentDisplayName, agentNameColor } from '../bold-agents.ts'
import { boldOneToOneLink } from '../bold-links.ts'
import { patchComment } from './code-api.ts'
import { inFolder } from './code-queries.ts'
import { commitsSince, placeOf, sentenceOf } from './code-words.ts'

/** The comments on the lines of one file, under it; answers stand under what they answer. */
export function LineComments({
  folder,
  comments,
  error,
  onRetry,
  agents,
  receivers,
  log,
  onLine,
}: {
  /** The folder's ref. */
  folder: string
  comments: readonly CodeComment[]
  error: unknown
  onRetry: () => void
  agents: readonly AgentSummary[]
  /** Agents that can get a comment in this folder. */
  receivers: readonly AgentSummary[]
  log: readonly GitLogEntry[]
  onLine: (line: number) => void
}) {
  const [showDone, setShowDone] = useState(false)
  const firsts = comments.filter(({ answerTo }) => answerTo === null)
  const open = firsts.filter(({ resolvedAt }) => resolvedAt === null)
  const done = firsts.filter(({ resolvedAt }) => resolvedAt !== null)
  if (!error && firsts.length === 0) return null
  const each = (comment: CodeComment) => (
    <li key={comment.id}>
      <OneComment {...{ folder, comment, agents, receivers, log, onLine }} />
      {comments
        .filter(({ answerTo }) => answerTo === comment.id)
        .map((answer) => (
          <OneComment
            key={answer.id}
            {...{ folder, comment: answer, agents, receivers, log, onLine }}
          />
        ))}
    </li>
  )
  return (
    <section className="code-comments" aria-label="Comments on this file">
      {error ? (
        <LoadProblem error={error} what="the comments on this file" onRetry={onRetry} />
      ) : null}
      {open.length > 0 && <ul>{open.map(each)}</ul>}
      {done.length > 0 && (
        <button
          type="button"
          className="link"
          aria-expanded={showDone}
          onClick={() => setShowDone(!showDone)}
        >
          {showDone ? 'Hide what is done' : `${done.length} done`}
        </button>
      )}
      {showDone && <ul>{done.map(each)}</ul>}
    </section>
  )
}

function OneComment({
  folder,
  comment,
  agents,
  receivers,
  log,
  onLine,
}: {
  folder: string
  comment: CodeComment
  agents: readonly AgentSummary[]
  receivers: readonly AgentSummary[]
  log: readonly GitLogEntry[]
  onLine: (line: number) => void
}) {
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const key = useRef({ what: '', id: '' })
  const { by, sent, answerTo, resolvedAt } = comment
  const agent = by.kind === 'agent' ? agents.find(({ id }) => id === by.id) : undefined
  const to = sent && agents.find(({ id }) => id === sent.agentId)
  const toName = to ? agentDisplayName(to) : sent?.agentId
  const ago = commitsSince(comment.at, log, CODE_LOG_MAX)
  async function patch(what: { resolved: boolean } | { sendTo: string }) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    const words = JSON.stringify(what)
    if (key.current.what !== words) key.current = { what: words, id: newId() }
    try {
      await patchComment(folder, comment.id, what, key.current.id)
      key.current = { what: '', id: '' }
      await client.invalidateQueries({ queryKey: inFolder(folder, 'comments') })
    } catch (error) {
      setProblem(sentenceOf(error, 'That didn’t work. Try again.'))
    }
    setBusy(false)
  }
  return (
    <div className="code-comment" data-answer={answerTo !== null || undefined}>
      {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}
      <div>
        <p>
          <b style={agent && { color: agentNameColor(agent) }}>
            {by.kind === 'person' ? 'You' : agent ? agentDisplayName(agent) : by.name}
          </b>{' '}
          {answerTo === null ? (
            <button
              type="button"
              className="code-comment-line"
              disabled={comment.place === 'gone'}
              onClick={() => onLine(comment.line)}
            >
              {placeOf(comment)}
            </button>
          ) : (
            'answered'
          )}
          : <span className="code-comment-text">{comment.text}</span>
        </p>
        {comment.place === 'gone' && answerTo === null && (
          <p className="code-quiet">
            It said: <code>{comment.lineText.trim() || 'an empty line'}</code>
          </p>
        )}
        <p className="code-comment-foot">
          {ago && <span>{ago}</span>}
          {answerTo === null && by.kind === 'person' && !sent && <span>Only for you</span>}
          {sent && (
            <Link to={boldOneToOneLink(sent.agentId)}>
              {answerTo === null && by.kind === 'person' ? `Sent to ${toName}` : 'Open the chat'}
            </Link>
          )}
          {answerTo === null && by.kind === 'person' && !sent && resolvedAt === null && (
            <>
              {receivers.map((one) => (
                <button
                  key={one.id}
                  type="button"
                  className="link"
                  disabled={busy}
                  onClick={() => void patch({ sendTo: one.id })}
                >
                  Send to {agentDisplayName(one)}
                </button>
              ))}
            </>
          )}
          {answerTo === null && (
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => void patch({ resolved: resolvedAt === null })}
            >
              {resolvedAt === null ? 'Done' : 'Open it again'}
            </button>
          )}
        </p>
        {problem && <p role="alert">{problem}</p>}
      </div>
    </div>
  )
}
