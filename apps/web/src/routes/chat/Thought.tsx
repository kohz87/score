import { firstWords } from './step-model.ts'
import { useStepOpen } from './use-step-open.ts'

/** A thought of a run: its first words on one line, the whole of it when opened. It is over once anything follows it. */
export function Thought({ at, text, thinking }: { at: string; text: string; thinking: boolean }) {
  const { props } = useStepOpen(at)
  return (
    <details className="chat-card chat-step chat-thinking" {...props}>
      <summary>
        <span className="chat-step-mark" aria-hidden>
          {thinking ? <span className="chat-step-spin" /> : '·'}
        </span>
        <span className="chat-step-verb">{thinking ? 'Thinking…' : 'Thought'}</span>
        <span className="chat-step-target">{firstWords(text)}</span>
        <span className="chat-step-chevron" aria-hidden />
      </summary>
      <p>{text}</p>
    </details>
  )
}
