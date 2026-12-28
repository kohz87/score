import type { RunningItem } from '@score/contract'
import type { ButtonHTMLAttributes } from 'react'
import { Chevron } from '../goal/goal-parts.tsx'
import { countOf } from './running-model.ts'
import type { Running } from './running-queries.ts'
import { useServerNow } from './running-queries.ts'
import { RunningList } from './RunningList.tsx'

/** "2 commands running" in a strip, "2 running" on a phone; a press opens the list over the chat. */
export function RunningCount({
  items,
  ...button
}: { items: readonly RunningItem[] } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const words = countOf(items)
  if (!words) return null
  const [count, what, state] = words
  return (
    <button type="button" className="goal-count" {...button}>
      <span className="run-count">
        {count} {what && <span className="run-wide">{what}</span>} {state}
      </span>
      <Chevron />
    </button>
  )
}

/** What the press opens. */
export function RunningOverChat({
  running,
  rows,
}: {
  running: Running | null
  rows: readonly RunningItem[]
}) {
  const now = useServerNow(running, true)
  return rows.length > 0 ? (
    <RunningList items={rows} now={now} />
  ) : (
    <p className="goal-quiet">Nothing runs now.</p>
  )
}
