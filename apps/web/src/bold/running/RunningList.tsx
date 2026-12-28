import type { RunningItem } from '@score/contract'
import { useState } from 'react'
import { useFocusKept } from './running-focus.ts'
import { forWords, keyOf, stateWord } from './running-model.ts'
import { stopItem } from './running-queries.ts'
import { showOutput } from './running-window.ts'

const Mark = ({ state }: { state: RunningItem['state'] }) =>
  state === 'running' ? (
    <i className="goal-spin" />
  ) : (
    <span className={`run-mark is-${state}`} aria-hidden="true">
      {state === 'done' ? '✓' : state === 'failed' ? '×' : '–'}
    </span>
  )

/** Ends one command or sub-agent. After a press it waits for the line to change. */
export function useStop(item: RunningItem) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  return {
    ...{ busy, problem },
    stop: () => {
      setBusy(true)
      setProblem(null)
      void stopItem(item).then((failed) => {
        setProblem(failed)
        // Ended: the news of it takes the button away.
        if (failed) setBusy(false)
      })
    },
  }
}

function Row({ item, now }: { item: RunningItem; now: number }) {
  const { busy, problem, stop } = useStop(item)
  const runs = item.state === 'running'
  const open = item.kind === 'command' ? 'Output' : 'Open'
  return (
    <li className="run-row">
      <div className="run-what">
        <Mark state={item.state} />
        <span
          className={`run-name${item.kind === 'command' ? ' is-command' : ''}`}
          title={item.name}
        >
          {item.name}
        </span>
        {runs && <span className="run-time">{forWords(now - Date.parse(item.startedAt))}</span>}
      </div>
      <div className="run-more">
        <span
          className={`run-kind${item.state === 'failed' || problem ? ' is-bad' : ''}`}
          role={problem ? 'alert' : undefined}
        >
          {problem ?? stateWord(item)}
        </span>
        <button
          type="button"
          className="link"
          aria-label={`${open}: ${item.name}`}
          onClick={() => showOutput(item)}
        >
          {open}
        </button>
        {runs && item.canStop && (
          <button
            type="button"
            className="link"
            aria-label={`${busy ? 'Stopping' : 'Stop'}: ${item.name}`}
            disabled={busy}
            onClick={stop}
          >
            {busy ? 'Stopping…' : 'Stop'}
          </button>
        )}
      </div>
    </li>
  )
}

export function RunningList({ items, now }: { items: readonly RunningItem[]; now: number }) {
  const kept = useFocusKept(items)
  return (
    <ul className="run-list" {...kept}>
      {items.map((item) => (
        <Row key={keyOf(item)} item={item} now={now} />
      ))}
    </ul>
  )
}
