import { useEffect, useMemo, useRef } from 'react'
import {
  clockSeconds,
  groupActivity,
  markerLabels,
  type ActivityEntry,
  type ActivityItem,
} from '../routes/watch/watch-model.ts'

const INITIAL_STEPS = 5

/** The steps as they were taken, first to last. A sub-agent's steps are one entry, in their own order. */
function inOrder(items: ActivityItem[]): ActivityEntry[] {
  return groupActivity(items)
    .map((entry) =>
      entry.type === 'item' ? entry : { ...entry, items: [...entry.items].reverse() },
    )
    .reverse()
}

/**
 * The Steps card (prototype): numbered as the slider counts them, the newest last. It shows the five newest until the ⋯
 * menu's "Full history", and scrolls in itself, so the request below it stays in sight.
 */
export function BoldScreenSteps({
  agentName,
  items,
  currentKey,
  live,
  locked,
  all,
  numberOf,
  onSelect,
}: {
  agentName: string
  items: ActivityItem[]
  currentKey: string | null
  live: boolean
  locked: boolean
  all: boolean
  /** The step's place on the slider, from 1; null when the slider has no such step. */
  numberOf: (item: ActivityItem) => number | null
  onSelect: (item: ActivityItem) => void
}) {
  const entries = useMemo(() => inOrder(items), [items])
  const holdsCurrent = (entry: ActivityEntry) =>
    entry.type === 'item'
      ? entry.item.key === currentKey
      : entry.items.some((item) => item.key === currentKey)
  // A replayed step that is older than the five newest opens the whole history, so the current step is always on screen.
  const expanded = all || entries.slice(0, -INITIAL_STEPS).some(holdsCurrent)
  const shown = expanded ? entries : entries.slice(-INITIAL_STEPS)
  const list = useRef<HTMLOListElement>(null)
  // The history opens at its newest end.
  useEffect(() => {
    if (all && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [all])
  // While replaying, the replayed step is kept in view inside the list (never the page). Live, a reader who went up in the
  // history is left where they are.
  useEffect(() => {
    if (live) return
    const box = list.current
    const current = box?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!box || !current) return
    const top =
      current.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    if (top < box.scrollTop || top + current.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = Math.max(0, top - 8)
  }, [currentKey, expanded, live])
  const row = (item: ActivityItem) => {
    const current = item.key === currentKey
    const number = numberOf(item)
    const time = clockSeconds(item.at)
    const where = item.desktop ? 'Desktop' : markerLabels[item.kind]
    return (
      <li key={item.key}>
        <button
          type="button"
          className={`bold-screen-step${current && !live ? ' sel' : ''}`}
          aria-current={current ? 'true' : undefined}
          title={`${where} at ${time}`}
          disabled={locked}
          onClick={() => onSelect(item)}
        >
          <span className="bold-screen-number">{number ?? '·'}</span>
          <span className="sr-only">{where}: </span>
          <span className="bold-screen-did">{item.text}</span>
          {expanded && (
            <time className="bold-screen-number" dateTime={item.at}>
              {time}
            </time>
          )}
        </button>
      </li>
    )
  }
  return (
    <section className="bold-screen-card" aria-label={`What ${agentName} did`}>
      <h2>Steps</h2>
      {items.length === 0 && (
        <p className="bold-screen-quiet">Nothing yet. Steps show up here as they happen.</p>
      )}
      <ol ref={list} className="bold-screen-steps">
        {shown.map((entry) =>
          entry.type === 'item' ? (
            row(entry.item)
          ) : (
            <li key={entry.key} className="bold-screen-group">
              <span className="bold-screen-quiet">
                Sub-agent · {entry.items.length} {entry.items.length === 1 ? 'step' : 'steps'}
              </span>
              <ol aria-label="Sub-agent steps">{entry.items.map(row)}</ol>
            </li>
          ),
        )}
      </ol>
    </section>
  )
}
