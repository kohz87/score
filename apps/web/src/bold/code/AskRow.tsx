import type { CodeAsk } from '@score/contract'
import { closedWords, KIND_NAME } from './ask-model.ts'
import { exactly, unseen } from './code-words.ts'
import './ask-card.css'

/** An ask in one row, where its card has no room: in the terminal and above the changes. It answers nothing itself. */
export function AskRow({ ask, onLook }: { ask: CodeAsk; onLook: () => void }) {
  const words = ask.kind === 'command' ? unseen(ask.card.command) : exactly(ask.card.branch)
  return (
    <div className="code-ask-row" data-protected="flex" data-state={ask.state} role="status">
      <span className="code-ask-row-say">
        {closedWords(ask) ?? `${KIND_NAME[ask.kind]} waits for your answer.`}
      </span>
      <code className="code-ask-row-words">{words}</code>
      <button type="button" className="code-pill" onClick={onLook}>
        {ask.state === 'open' ? 'Look and answer' : 'Details'}
      </button>
    </div>
  )
}
