import { COMPACT_KEEP_CHARS } from '@score/contract'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { useCompactionMark } from '../../live/use-activity.ts'
import type { MeterProps } from '../../routes/chat/context-meter-types.ts'
import { LOST, SENT, waitOf, type Asked } from '../../routes/chat/compaction-wait.ts'
import {
  nextMoment,
  roomSessionId,
  startCompaction,
  stopCompaction,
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

/** "Compact now" and "Stop" are one button: a second press is for the one that was seen, not for the one that has just come. */
const SETTLES_MS = 1_000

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
  const [asked, setAsked] = useState<Asked | null>(null)
  const [stopping, setStopping] = useState(false)
  const [problem, setProblem] = useState<{ of: 'start' | 'stop'; words: string } | null>(null)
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

  const wait = waitOf(asked, answered, data)
  const isAsked = wait === 'waits'
  const size = sizeOf(context)
  const answer = compaction && compaction.commandId !== seen ? compaction : null
  const stand = standOf({
    ...{ size, answer, isLost: wait === 'lost' },
    isSummingUp: isAsked || context?.now === 'compacting',
    works: context?.now === 'working' || status === 'working',
  })

  const isWorking = stand === 'working'
  if (stopping && !isWorking) setStopping(false)
  const last = useRef({ isWorking, at: -Infinity })
  useEffect(() => {
    if (last.current.isWorking !== isWorking) last.current = { isWorking, at: Date.now() }
  }, [isWorking])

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
    if (isAsked) return
    setSeen(compaction?.commandId ?? null)
    setAsked(null)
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
    setAsked(SENT)
    try {
      const words = keep.trim()
      const id = await startCompaction(agentId, sessionId, words ? { keep: words } : {})
      setAsked({ id, at: nextMoment() })
    } catch (failure) {
      setAsked(null)
      setProblem({
        of: 'start',
        words:
          failure instanceof ApiError && failure.status === 409
            ? failure.message
            : 'Couldn’t start compacting. Try again.',
      })
      refetch()
    }
  }
  /** Only the compaction. That it ended is told like any other end of it. */
  async function stop() {
    setProblem(null)
    setStopping(true)
    try {
      await stopCompaction(agentId, sessionId)
    } catch {
      setStopping(false)
      setProblem({ of: 'stop', words: 'Couldn’t stop it. Try again.' })
      refetch()
    }
  }
  function press() {
    if (Date.now() - last.current.at < SETTLES_MS) return
    if (isWorking) void stop()
    else if (!isOff) void compact()
  }

  const NOTES = {
    ready: `${name} sums up the older part and goes on with that. The chat you see stays. This uses some of your plan.`,
    working: (
      <>
        {name} is summing up. You can go on writing: it reads your message afterwards.
        <span className="sr-only"> The button says Stop now, and ends it.</span>
      </>
    ),
    done: answer && doneWords(answer),
    busy: `${name} is working. You can compact when it has answered. If it gets full before that, it shortens by itself.`,
    refused: answer ? refusedWords(answer) : LOST,
    short: 'Nothing to compact yet: the chat is still short.',
    unknown: `It is known after the ${context?.window ? 'next' : 'first'} reply.`,
  }
  const isOff = stand !== 'ready' && stand !== 'refused'
  const trouble = problem && (problem.of === 'stop' ? isWorking : !isOff) ? problem.words : null
  const isFull = !isWorking && isNearlyFull(size)
  return (
    <MeterPanel
      {...{ name, open, isFull }}
      onOpen={show}
      words={
        isWorking ? (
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
          press()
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
        <p className={`cx-note${trouble || stand === 'refused' ? ' is-bad' : ''}`} role="status">
          {trouble ?? NOTES[stand]}
        </p>
        <div className="chat-ctx-actions">
          <button
            type="submit"
            className="chat-ctx-primary"
            aria-label={isWorking ? 'Stop compacting' : undefined}
            disabled={isWorking ? stopping : isOff}
            onKeyDown={(event) => {
              // A key that is held down presses again and again.
              if (event.repeat) event.preventDefault()
            }}
          >
            {isWorking ? 'Stop' : 'Compact now'}
          </button>
        </div>
      </form>
    </MeterPanel>
  )
}
