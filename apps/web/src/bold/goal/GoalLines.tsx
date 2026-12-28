import type { GoalLineView } from '@score/contract'
import { evidence, LINE_MARKS } from './goal-words.ts'

export const LineMark = ({ state }: { state: GoalLineView['state'] }) => (
  <span className={`goal-mark is-${state}`} aria-hidden="true">
    {LINE_MARKS[state].mark}
  </span>
)

/** The lines of "Done when": what holds, and who found it. */
export function GoalLines({ lines }: { lines: readonly GoalLineView[] }) {
  return (
    <ul className="goal-found">
      {lines.map((line) => (
        <li key={line.id}>
          <LineMark state={line.state} />
          <span className="goal-found-words">
            <span className={line.kind === 'command' ? 'goal-mono' : undefined}>{line.words}</span>
            {evidence(line) && <span className="goal-quiet">{evidence(line)}</span>}
          </span>
          <span className="goal-quiet">{LINE_MARKS[line.state].words}</span>
        </li>
      ))}
    </ul>
  )
}
