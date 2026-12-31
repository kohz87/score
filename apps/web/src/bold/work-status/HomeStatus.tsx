import type { HomeWork, HomeWorkLine } from '@score/contract'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useStreamQuery } from '../../data/query-client.ts'
import { roomsQuery } from '../../routes/chat/queries.ts'
import { boldChatLink } from '../bold-links.ts'
import { Chevron } from '../goal/goal-parts.tsx'
import { clock } from '../goal/goal-words.ts'
import { forWords } from '../running/running-model.ts'
import { requestPlace } from '../room/press-guard.ts'
import { useServerNow } from '../running/running-queries.ts'
import { useSteady } from './use-steady.ts'
import { homeMark, homeRows, homeTotal, homeWords, LINE_MARK, lineWords, nameOf, NOTHING } from './home-model.ts' // prettier-ignore
import { useHomeCard } from './HomeCard.tsx'
import { WorkDialog } from './WorkDialog.tsx'
import { WorkMark } from './WorkRows.tsx'
import '../goal/goal.css'
import '../room/bold-request-queue.css'
import './work-status.css'
import './home-status.css'

/** Where the line's chat is. */
function useChatHref() {
  const directs = useStreamQuery(roomsQuery).data?.directs
  return ({ roomId, jobId }: HomeWorkLine) => {
    const direct = directs?.find(({ id }) => id === roomId)
    const agentId = direct && (direct.leadAgentId ?? direct.members[0])
    return agentId
      ? boldChatLink(agentId, jobId)
      : `/b?${new URLSearchParams({ room: roomId, job: jobId }).toString()}`
  }
}

function Line({
  line,
  next,
  now,
  isListed,
  href,
  onOpen,
}: {
  line: HomeWorkLine
  next: readonly string[]
  now: number
  /** In the window, under a heading that says how it stands: here the time is told of all. */
  isListed: boolean
  href: string
  onOpen?: () => void
}) {
  const { kind, at } = line
  const newest = lineWords(line)
  // What it does now has a time of its own: that of the whole turn would be taken for it.
  const steady = useSteady(newest, line.now === undefined ? at : (line.nowSince ?? null))
  // What waits for the person, and a step of its list, stand there at once.
  const isQuiet = kind === 'works' && line.step === null
  const { words, since } = isQuiet ? steady : { words: newest, since: at }
  const side =
    kind === 'works' || (isListed && kind === 'asks')
      ? since && forWords(now - Date.parse(since))
      : isListed
        ? clock(at)
        : kind === 'asks'
          ? 'Waits for you'
          : 'Failed'
  const tone = isListed || kind === 'works' ? '' : ` is-${kind}`
  return (
    <Link className={`wst-line${isQuiet ? ' is-quiet' : ''}`} to={href} onClick={onOpen}>
      <WorkMark mark={LINE_MARK[kind]} />
      <b title={nameOf(line)}>{nameOf(line)}</b>
      <span className="wst-text" title={words}>
        {words}
      </span>
      <span className={`wst-side${tone}`}>{side}</span>
      {next.map((step, n) => (
        <span key={n} className="wst-next">
          {n === 0 ? 'Next: ' : ''}
          {step}
        </span>
      ))}
    </Link>
  )
}

const GROUPS = [
  ['asks', 'Waits for you', 0],
  ['failed', 'Failed', 0],
  ['works', 'At work', 1],
] as const

/** Above the chat on Home: what is at work in all chats. On a phone it is one line that opens the same. Whether it stands there says HomeCard.tsx. */
export function HomeStatus() {
  const { work, isIn, isBrought } = useHomeCard()
  const [isOpen, setOpen] = useState(false)
  const now = useServerNow(work, work !== null)
  if (!work || !isIn) return null
  return <Shown {...{ work, now, isBrought, isOpen, setOpen }} />
}

function Shown({
  work,
  now,
  isBrought,
  isOpen,
  setOpen,
}: {
  work: HomeWork
  now: number
  isBrought: boolean
  isOpen: boolean
  setOpen: (open: boolean) => void
}) {
  const href = useChatHref()
  const { rows, more } = homeRows(work)
  const isIdle = homeTotal(work) === 0
  const words = isIdle ? NOTHING : homeWords(work.counts)
  const title = useRef<HTMLHeadingElement>(null)
  const bar = useRef<HTMLButtonElement>(null)
  // The button that brought it is gone. Only one of the two is drawn, and what isn't takes no focus.
  useLayoutEffect(() => {
    if (!isBrought) return
    title.current?.focus({ preventScroll: true })
    if (document.activeElement !== title.current) bar.current?.focus({ preventScroll: true })
  }, [isBrought])
  return (
    <>
      {/* Known to the guard of the page: when it comes, what it pushes down can't be pressed at once, nor it itself there. */}
      <section className="wst-home" aria-label="Work status" ref={requestPlace('home-status')}>
        <div className="wst-head">
          <h2 ref={title} tabIndex={-1}>
            Work status
          </h2>
          {/* An empty line, so that the head keeps its height. */}
          <span className="goal-quiet">{isIdle ? <>&nbsp;</> : words}</span>
        </div>
        <div className="wst-lines">
          {isIdle && <p className="goal-quiet">{NOTHING}</p>}
          {rows.map(({ line, next }) => (
            <Line key={line.jobId} {...{ line, next, now, href: href(line) }} isListed={false} />
          ))}
          {more > 0 && (
            <button type="button" className="link" onClick={() => setOpen(true)}>
              {more} more
            </button>
          )}
        </div>
      </section>
      <span className="wst-home-line" ref={requestPlace('home-status-bar')}>
        <button
          ref={bar}
          type="button"
          className="wst-home-bar"
          aria-label={`Work status: ${words}`}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <WorkMark mark={isIdle ? 'next' : homeMark(work.counts)} />
          <span>{words}</span>
          <Chevron />
        </button>
      </span>
      {isOpen && (
        <WorkDialog onClose={() => setOpen(false)}>
          <div className="wst-groups">
            {isIdle && <p className="goal-quiet">{NOTHING}</p>}
            {GROUPS.map(([kind, title, next]) => {
              const lines = work.lines.filter((line) => line.kind === kind)
              return (
                lines.length > 0 && (
                  <section key={kind}>
                    <h3 className={`wst-title is-${kind}`}>{title}</h3>
                    {lines.map((line) => (
                      <Line
                        key={line.jobId}
                        {...{ line, now, href: href(line) }}
                        next={line.next.slice(0, next)}
                        isListed
                        onOpen={() => setOpen(false)}
                      />
                    ))}
                  </section>
                )
              )
            })}
            {work.linesLeft > 0 && (
              <p className="goal-quiet">{`${work.linesLeft} more, too many to show`}</p>
            )}
          </div>
        </WorkDialog>
      )}
    </>
  )
}
