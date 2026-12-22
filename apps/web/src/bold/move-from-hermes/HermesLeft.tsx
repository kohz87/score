import type { HermesLeftResponse } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { settingProblem } from '../setting-problem.ts'
import { dayOf } from './move-model.ts'
import { hermesLeftQuery, takeBack, useReadAgain } from './move-queries.ts'
import { MoveDialog } from './MoveDialog.tsx'
import { focusBack } from './MoveFrame.tsx'
import { LeaveDialog } from './LeaveInHermes.tsx'
import './move.css'

type Asked = { what: 'move' | 'leave'; agentId: string; name: string }

/** Settings › Connections: what still ties Score to Hermes. Nothing on a server without the move. */
export function HermesLeft() {
  const query = useQuery(hermesLeftQuery)
  const [asked, setAsked] = useState<Asked | null>(null)
  if (query.data === null) return null
  return (
    <section className="card bold-hermes-left" aria-labelledby="hermes-left-title">
      <h3 id="hermes-left-title">Agents on Hermes</h3>
      {query.isPending && <p role="status">Looking which agents are still on Hermes…</p>}
      {query.isError && (
        <div className="row wrap">
          <p role="alert">{settingProblem(query.error, 'Couldn’t read this.').text}</p>
          <button
            type="button"
            className="btn sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Try again
          </button>
        </div>
      )}
      {query.data && <Lists left={query.data} onAsk={setAsked} />}
      {asked?.what === 'move' && (
        <MoveDialog
          {...asked}
          onClose={() => {
            setAsked(null)
            focusBack(`hermes-move-${asked.agentId}`, 'hermes-left-title')
          }}
        />
      )}
      {asked?.what === 'leave' && (
        <LeaveDialog
          {...asked}
          onClose={() => {
            setAsked(null)
            focusBack(`hermes-leave-${asked.agentId}`, 'hermes-left-title')
          }}
        />
      )}
    </section>
  )
}

function Lists({
  left: { onHermes, left, lastMove, onTwice, unreadable },
  onAsk,
}: {
  left: HermesLeftResponse
  onAsk: (asked: Asked) => void
}) {
  return (
    <>
      {onTwice.length > 0 && (
        <div className="bold-move-twice" data-protected="block" role="alert">
          <b>On in Hermes and in Score, so each would run twice:</b>
          <ul>
            {onTwice.map(({ agentId, jobId, title }) => (
              <li key={`${agentId} ${jobId}`}>
                {title} <span className="muted">of {agentId}</span>
              </li>
            ))}
          </ul>
          Turn each off in one of the two.{' '}
          <Link className="link" to="/b/tasks/repeating">
            Open the jobs in Score
          </Link>
        </div>
      )}
      {unreadable.length > 0 && (
        <p role="note">
          Couldn’t read the jobs of {unreadable.join(', ')} in Hermes, so Score can’t say whether
          one runs twice.
        </p>
      )}
      {onHermes.length === 0 ? (
        <p>No agent of the team runs on Hermes.</p>
      ) : (
        <ul className="bold-hermes-rows" aria-label="Still on Hermes">
          {onHermes.map(({ agentId, name }) => (
            <li key={agentId}>
              <b>{name}</b>
              <span className="row wrap">
                <button
                  type="button"
                  id={`hermes-leave-${agentId}`}
                  className="btn sm ghost"
                  aria-label={`Leave ${name} in Hermes`}
                  onClick={() => onAsk({ what: 'leave', agentId, name })}
                >
                  Leave in Hermes
                </button>
                <button
                  type="button"
                  id={`hermes-move-${agentId}`}
                  className="btn sm"
                  aria-label={`Move ${name}`}
                  onClick={() => onAsk({ what: 'move', agentId, name })}
                >
                  Move
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {left.length > 0 && (
        <>
          <h4>Left in Hermes</h4>
          <ul className="bold-hermes-rows" aria-label="Left in Hermes">
            {left.map((agent) => (
              <LeftRow key={agent.agentId} {...agent} />
            ))}
          </ul>
        </>
      )}
      {lastMove && (
        <p className="muted">
          Last move: {lastMove.agentId}, {dayOf(lastMove.at)}. The way back stays open until{' '}
          {dayOf(lastMove.waitUntil)}.
        </p>
      )}
    </>
  )
}

function LeftRow({ agentId, name, leftAt }: HermesLeftResponse['left'][number]) {
  const client = useQueryClient()
  const readAgain = useReadAgain(agentId)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  async function back() {
    setBusy(true)
    setProblem(null)
    try {
      await takeBack(client, agentId)
      readAgain()
    } catch (error) {
      setProblem(settingProblem(error, 'This agent can’t be taken back.').text)
      setBusy(false)
    }
  }
  return (
    <li>
      <span>
        <b>{name}</b> <span className="muted">since {dayOf(leftAt)}</span>
      </span>
      <button
        type="button"
        className="btn sm"
        aria-label={`Take ${name} back`}
        disabled={busy}
        onClick={() => void back()}
      >
        {busy ? 'Taking back…' : 'Take back'}
      </button>
      {problem && <p role="alert">{problem}</p>}
    </li>
  )
}
