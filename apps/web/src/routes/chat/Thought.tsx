import type { ReactNode } from 'react'
import type { ListsPart } from './own-lists.ts'
import { firstWords } from './step-model.ts'
import { useStepOpen } from './use-step-open.ts'

/** A thought of a run: its first words on one line, the whole of it when opened. It is over once anything follows it. */
export const Thought = ({
  at,
  text,
  thinking,
}: {
  at: string
  text: string
  thinking: boolean
}) => (
  <Line
    {...{ at, text }}
    mark={thinking ? <span className="chat-step-spin" /> : '·'}
    verb={thinking ? 'Thinking…' : 'Thought'}
    target={firstWords(text)}
  />
)

/** The lists of steps that the agent wrote before its newest one, as it wrote them. */
export const EarlierLists = ({ at, part: { lists, text } }: { at: string; part: ListsPart }) => (
  <Line
    {...{ at, text }}
    mark="·"
    verb="Steps"
    target={lists === 1 ? '1 earlier list' : `${lists} earlier lists`}
  />
)

function Line(line: { at: string; text: string; mark: ReactNode; verb: string; target: string }) {
  const { props } = useStepOpen(line.at)
  return (
    <details className="chat-card chat-step chat-thinking" {...props}>
      <summary>
        <span className="chat-step-mark" aria-hidden>
          {line.mark}
        </span>
        <span className="chat-step-verb">{line.verb}</span>
        <span className="chat-step-target">{line.target}</span>
        <span className="chat-step-chevron" aria-hidden />
      </summary>
      <p>{line.text}</p>
    </details>
  )
}
