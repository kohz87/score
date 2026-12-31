import { COMPACT_KEEP_CHARS } from '@score/contract'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { useCompactionMark } from '../../live/use-activity.ts'
import type { MeterProps } from '../../routes/chat/context-meter-types.ts'
import {
  roomSessionId,
  startCompaction,
  type SessionContextState,
} from '../../routes/chat/room-actions.ts'
import {
  doneWords,
  isNearlyFull,
  refusedWords,
  shortensWords,
  sizeOf,
  sizeWords,
  standOf,
} from './chat-size.ts'
import { MeterPanel } from './MeterPanel.tsx'

/** Asked, and the server hasn't said under which name yet. */
const ASKED = 'asked'

/** How full the chat of a Claude Code agent is, and "Compact now". The server and the program say it all; nothing is guessed. */
export function ChatSize({
  roomId,
  agentId,
  name,
  sessionId = roomSessionId(roomId, agentId),
  finishedReplies,
  confirmSignal,
  program,
  data,
  refetch,
}: MeterProps & { data: SessionContextState | undefined; refetch: () => void }) {
  const [open, setOpen] = useState(false)
  const [keep, setKeep] = useState('')
  const [asked, setAsked] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const status = program?.status
  const context = data?.context
  const compaction = data?.compaction ?? null
  // An answer may come before the server's reply to the request, and one from another browser after it (S2-011).
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set())
  const [seen, setSeen] = useState<string | null>(null)
  if (compaction && !answered.has(compaction.commandId)) {
    setAnswered(new Set(answered).add(compaction.commandId))
    // They were for that one.
    if (asked !== null && compaction.status === 'compacted') setKeep('')
  }

  const isAsked = asked !== null && !answered.has(asked)
  const size = sizeOf(context)
  const answer = compaction && compaction.commandId !== seen ? compaction : null
  const stand = standOf({
    ...{ size, answer },
    isSummingUp: isAsked || context?.now === 'compacting',
    works: context?.now === 'working' || status === 'working',
  })

  const told = data?.told
  useEffect(() => {
    refetch()
  }, [finishedReplies, status, compaction?.commandId, told]) // eslint-disable-line react-hooks/exhaustive-deps -- only what may have changed it reads it again
  const markCompacting = useCompactionMark()
  useEffect(() => {
    markCompacting(agentId, isAsked)
    return () => markCompacting(agentId, false)
  }, [agentId, isAsked, markCompacting])

  /** What was answered before is over once the window is opened again. */
  function show(next: boolean) {
    setOpen(next)
    if (!next) return
    setProblem(null)
    if (!isAsked) setSeen(compaction?.commandId ?? null)
  }
  const [given, setGiven] = useState(confirmSignal)
  if (confirmSignal && confirmSignal !== given) {
    setGiven(confirmSignal)
    show(true)
    if (confirmSignal.words) setKeep(confirmSignal.words.slice(0, COMPACT_KEEP_CHARS))
  }
  const before = useRef(confirmSignal)
  useEffect(() => {
    // One from before this was drawn was for another chat.
    if (given !== before.current) input.current?.focus({ preventScroll: true })
  }, [given])

  async function compact() {
    setProblem(null)
    setSeen(compaction?.commandId ?? null)
    setAsked(ASKED)
    try {
      const words = keep.trim()
      setAsked(await startCompaction(agentId, sessionId, words ? { keep: words } : {}))
    } catch (failure) {
      setAsked(null)
      setProblem(
        failure instanceof ApiError && failure.status === 409
          ? failure.message
          : 'Couldn’t start compacting. Try again.',
      )
      refetch()
    }
  }

  const NOTES = {
    ready: `${name} sums up the older part and goes on with that. The chat you see stays. This uses some of your plan.`,
    working: `${name} is summing up. You can go on writing: it reads your message afterwards.`,
    done: answer && doneWords(answer),
    busy: `${name} is working. You can compact when it has answered. If it gets full before that, it shortens by itself.`,
    refused: answer && refusedWords(answer),
    short: 'Nothing to compact yet: the chat is still short.',
    unknown: 'It is known after the first reply.',
  }
  const isOff = stand !== 'ready' && stand !== 'refused'
  const isProblem = problem !== null && !isOff
  const isFull = stand !== 'working' && isNearlyFull(size)
  return (
    <MeterPanel
      {...{ name, open, isFull }}
      onOpen={show}
      words={
        stand === 'working' ? (
          'Compacting…'
        ) : (
          <>
            Context <span>{size ? `${size.percent}%` : data ? 'not known' : '…'}</span>
          </>
        )
      }
    >
      <p className="chat-ctx-summary">{sizeWords(size)}</p>
      <p className="chat-ctx-meta">{shortensWords(context, size)}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!isOff) void compact()
        }}
      >
        <label className="cx-label">
          What must it keep?<span>Optional</span>
          <input
            ref={input}
            type="text"
            className="cx-keep"
            maxLength={COMPACT_KEEP_CHARS}
            placeholder="For example: the colours we chose"
            autoComplete="off"
            value={keep}
            disabled={isOff}
            onChange={(event) => setKeep(event.target.value)}
          />
        </label>
        <p className={`cx-note${isProblem || stand === 'refused' ? ' is-bad' : ''}`} role="status">
          {isProblem ? problem : NOTES[stand]}
        </p>
        <div className="chat-ctx-actions">
          <button type="submit" className="chat-ctx-primary" disabled={isOff}>
            {stand === 'working' ? 'Compacting…' : 'Compact now'}
          </button>
        </div>
      </form>
    </MeterPanel>
  )
}
