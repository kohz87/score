import type { McpServer } from '@score/contract'
import { placeName } from '../../routes/chat/approval-list-model.ts'
import { settingProblem } from '../setting-problem.ts'
import { useForgetAnswered } from './connector-queries.ts'
import './connector-answered.css'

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
            <span className="small muted">
              <code>{tool}</code>, since {new Date(at).toLocaleDateString()}
            </span>
            <blockquote data-protected="block" dir="auto">
              {words.map((line, index) => (
                <p key={index}>
                  {line.map((piece, place) =>
                    typeof piece === 'string' ? (
                      piece
                    ) : (
                      <mark key={place}>{placeName(piece.open)}</mark>
                    ),
                  )}
                </p>
              ))}
            </blockquote>
            <div className="row wrap">
              <span className="small">
                Score’s answer: <code>{answer}</code>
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
