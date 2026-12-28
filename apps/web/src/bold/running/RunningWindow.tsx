import type { AgentSummary, RunningItem } from '@score/contract'
import { useEffect, useId, useRef, useState } from 'react'
import { copyText } from '../../data/clipboard.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { focusLine, placeOf } from './running-focus.ts'
import { forWords, keyOf, kindWord } from './running-model.ts'
import {
  itemSeen,
  useChatRunning,
  useItemOutput,
  useServerNow,
  type Running,
} from './running-queries.ts'
import { showOutput, useShownOutput } from './running-window.ts'
import { useStop } from './RunningList.tsx'
import './running.css'

/** The window with the output, once for a chat. It stays when the line it was opened from goes. */
export function RunningWindow({
  roomId,
  jobId,
  agents,
}: {
  roomId: string | null
  jobId: string | null
  agents: readonly AgentSummary[]
}) {
  const shown = useShownOutput()
  const running = useChatRunning(shown ? roomId : null, jobId, true)
  // Another chat: the window was for the one before.
  useEffect(() => () => showOutput(null), [roomId, jobId])
  if (!shown) return null
  const same = (one: RunningItem) => keyOf(one) === keyOf(shown)
  const item = running?.items.find(same) ?? running?.over.find(same) ?? shown
  const agent = agents.find((one) => one.id === item.agentId)
  return (
    <Output
      key={keyOf(item)}
      item={item}
      running={running}
      of={agent ? agentDisplayName(agent) : null}
    />
  )
}

const ENDED = { running: '', done: 'done', failed: 'failed', stopped: 'stopped' } as const

function Output({
  item,
  running,
  of,
}: {
  item: RunningItem
  running: Running | null
  of: string | null
}) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const lines = useRef<HTMLPreElement>(null)
  /** The person hasn't scrolled away from the end. */
  const atEnd = useRef(true)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const runs = item.state === 'running'
  const now = useServerNow(running, runs)
  const { data, isError, isPending } = useItemOutput(item)
  const { busy, problem, stop } = useStop(item)
  const failed = item.state === 'failed'
  const read = !isPending && !isError

  useEffect(() => {
    const element = dialog.current
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const place = from && placeOf(from)
    if (typeof element?.showModal === 'function' && !element.open) element.showModal()
    return () => {
      if (typeof element?.close === 'function' && element.open) element.close()
      if (from?.isConnected) from.focus()
      // Its line went while the window was open, as a failure does that was looked at.
      if (place && document.activeElement !== from) focusLine(place.list, place.at)
    }
  }, [])
  useEffect(() => {
    // Before the panel beneath it, and also when the focus was on Stop, which can't be pressed any more.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      showOutput(null)
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [])
  useEffect(() => {
    // Looked at: it needn't wait in the list any more, on no screen.
    if (failed && read) void itemSeen(item).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for this command, not with each word of it
  }, [failed, read])
  useEffect(() => {
    const element = lines.current
    if (element && atEnd.current) element.scrollTop = element.scrollHeight
  }, [data?.text])
  useEffect(() => {
    if (copied === null) return
    const timer = setTimeout(() => setCopied(null), 2_000)
    return () => clearTimeout(timer)
  }, [copied])

  const took = Date.parse(item.endedAt ?? item.startedAt) - Date.parse(item.startedAt)
  const code = item.exitCode ? ` with exit code ${item.exitCode}` : ''
  const nothing = isError
    ? 'Couldn’t load it. Close this and try again.'
    : isPending
      ? 'Loading…'
      : data === null
        ? 'Score has nothing of what it wrote.'
        : 'Nothing written yet.'
  return (
    <dialog
      ref={dialog}
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className="run-dialog"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        showOutput(null)
      }}
    >
      <div className="run-dialog-head">
        <h2 id={id} className={item.kind === 'command' ? 'is-command' : undefined}>
          {item.name}
        </h2>
        <button type="button" className="btn sm ghost" onClick={() => showOutput(null)}>
          Close
        </button>
      </div>
      <p className="goal-quiet">
        {kindWord(item)}
        {item.kind === 'agent' && of ? ` of ${of}` : ''} ·{' '}
        {runs
          ? `running for ${forWords(now - Date.parse(item.startedAt))}`
          : `${ENDED[item.state]}${code} after ${forWords(took)}`}
        {data?.cut ? ' · only the end is kept' : ''}
      </p>
      <pre
        ref={lines}
        className="run-lines"
        tabIndex={0}
        aria-label="The last lines"
        onScroll={({ currentTarget: at }) => {
          atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 30
        }}
      >
        {data?.text || nothing}
      </pre>
      <div className="run-dialog-acts">
        {problem && (
          <p className="run-problem" role="alert">
            {problem}
          </p>
        )}
        <button
          type="button"
          className="btn ghost"
          disabled={!data?.text}
          onClick={() => void copyText(data?.text ?? '').then((ok) => setCopied(ok ? 'yes' : 'no'))}
        >
          {copied === null ? 'Copy' : copied === 'yes' ? 'Copied' : 'Couldn’t copy'}
        </button>
        {runs && item.canStop && (
          <button type="button" className="btn" disabled={busy} onClick={stop}>
            {busy ? 'Stopping…' : 'Stop'}
          </button>
        )}
      </div>
    </dialog>
  )
}
