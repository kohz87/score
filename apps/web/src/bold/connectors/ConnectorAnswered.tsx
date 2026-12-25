import type { AnsweredPart, McpServer } from '@score/contract'
import { placeName } from '../../routes/chat/approval-list-model.ts'
import { settingProblem } from '../setting-problem.ts'
import { readable, readWords, toolTitle } from './answered-words.ts'
import { useForgetAnswered } from './connector-queries.ts'
import './connector-answered.css'

/** Words of the server, as letters only, with the open places named. */
const Lines = ({ words }: { words: readonly AnsweredPart[] }) =>
  words.map((line, index) => (
    <p key={index}>
      {line.map((piece, place) =>
        typeof piece === 'string' ? piece : <mark key={place}>{placeName(piece.open)}</mark>,
      )}
    </p>
  ))

/** The questions of a connector's server that Allow in Score answers from now on, with all their words, and the way back. */
export function ConnectorAnswered({ server }: { server: McpServer }) {
  const forget = useForgetAnswered()
  const { answered = [], label } = server
  if (answered.length === 0) return null
  return (
    <section
      className="card bold-connector-answered"
      data-protected="block"
      aria-labelledby="connector-answered-title"
    >
      <h3 id="connector-answered-title">Questions you have answered for good</h3>
      <p className="small muted">
        When {label} asks one of these about a call you have just allowed in Score, that Allow
        answers it. One other word, and you are asked.
      </p>
      <ul>
        {answered.map(({ id, tool, words, answer, at }) => (
          <li key={id}>
            <div className="bold-connector-answered-head">
              <b>{toolTitle(server, tool)}</b>
              <span className="small muted">since {new Date(at).toLocaleDateString()}</span>
            </div>
            <blockquote data-protected="block" dir="auto">
              <Lines words={readWords(words)} />
            </blockquote>
            <details className="small">
              <summary>Show the exact text</summary>
              <div className="bold-connector-exact" dir="auto">
                <Lines words={words} />
              </div>
              <p className="muted">
                Tool: <code>{tool}</code>. Answer: <code>{answer}</code>.
              </p>
            </details>
            <div className="row wrap">
              <span>
                Your answer: <b>{readable(answer)}</b>
              </span>
              <button
                type="button"
                className="btn sm ghost"
                disabled={forget.isPending}
                onClick={() => forget.mutate({ id: server.id, question: id })}
              >
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>
      {forget.isError && (
        <p role="alert">{settingProblem(forget.error, 'It is removed already.').text}</p>
      )}
    </section>
  )
}
