import type { AgentSummary } from '@score/contract'
import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { ApiError } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { useStreamQuery, useStreamQueryRefetch } from '../../data/query-client.ts'
import { useMediaQuery } from '../../data/use-media.ts'
import { agentsQuery } from '../../routes/chat/queries.ts'
import { useTurnedOffAgents } from '../../routes/team/turned-off.ts'
import { agentDisplayName, canTalkTo } from '../bold-agents.ts'
import { boldOneToOneLink } from '../bold-links.ts'
import { NO_LIST } from '../bold-shell-model.ts'
import { askInDirectChat, useDrawers } from './boards-queries.ts'
import { drawRequest } from './draw-request.ts'
import { remember, remembered } from './remembered.ts'

type Board = { id: string; name: string }

/** The panel beside the canvas. From 1180px down it isn't there, as in the prototype, and reads nothing. */
export function AskToDraw(props: { board: Board; children?: ReactNode }) {
  return useMediaQuery(NO_LIST) ? null : <AskPanel {...props} />
}

const NO_AGENTS: AgentSummary[] = []

function AskPanel({ board, children }: { board: Board; children?: ReactNode }) {
  const list = useStreamQuery(agentsQuery)
  const refetch = useStreamQueryRefetch(agentsQuery)
  const agents = list.data ?? NO_AGENTS
  const turnedOff = useTurnedOffAgents(agents)
  const there = agents.filter((agent) => canTalkTo(agent) && !turnedOff.has(agent.id))
  const access = useDrawers(there)
  const { drawers } = access
  // A list that isn't there says nothing about who may draw: not "turn it on", but what went wrong.
  const read = list.data
    ? access
    : { pending: list.status === 'pending', error: list.error, retry: () => void refetch() }
  return (
    <aside className="board-ask" aria-labelledby="board-ask-title">
      <h2 id="board-ask-title">Ask an agent to draw</h2>
      {drawers.length > 0 ? (
        <AskForm board={board} drawers={drawers} />
      ) : read.error ? (
        <LoadProblem error={read.error} what="which agents may draw" onRetry={read.retry} />
      ) : read.pending ? (
        <p role="status">Looking for agents that may draw…</p>
      ) : (
        <p>
          <Link to={there[0] ? accessOf(there[0].id) : '/b/agents'}>
            Turn on Score’s tools for an agent first
          </Link>
          , with writing.
        </p>
      )}
      <p>
        Double-click a card to edit its text. Drag to move it, pull a corner to change its size.
      </p>
      {children}
    </aside>
  )
}

const accessOf = (agentId: string) => `/b/agents/${encodeURIComponent(agentId)}#agent-score-access`

function AskForm({ board, drawers }: { board: Board; drawers: readonly AgentSummary[] }) {
  const [picked, setPicked] = useState(() => remembered('asked'))
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState<AgentSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** The same for a second try, so that a lost answer doesn't ask twice. */
  const key = useRef<{ of: string; key: string } | null>(null)
  const agent = drawers.find(({ id }) => id === picked) ?? drawers[0]!
  const name = agentDisplayName(agent)

  async function ask() {
    if (busy || !text.trim()) return
    setBusy(true)
    setError(null)
    setAsked(null)
    const request = drawRequest(board, text)
    const of = `${agent.id} ${request}`
    if (key.current?.of !== of) key.current = { of, key: newId() }
    try {
      await askInDirectChat(agent.id, request, key.current.key)
      key.current = null
      remember('asked', agent.id)
      setPicked(agent.id)
      setText('')
      setAsked(agent)
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status >= 400 && failure.status < 500
          ? failure.message
          : `Couldn’t ask ${name}. Try again.`,
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void ask()
      }}
    >
      <textarea
        rows={3}
        aria-label="What to draw"
        placeholder="e.g. Add the steps after launch"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {drawers.length > 1 && (
        <select
          className="board-select"
          aria-label="Which agent"
          value={agent.id}
          onChange={(event) => setPicked(event.target.value)}
        >
          {drawers.map((one) => (
            <option key={one.id} value={one.id}>
              {agentDisplayName(one)}
            </option>
          ))}
        </select>
      )}
      <button type="submit" className="btn primary" disabled={busy || !text.trim()}>
        {busy ? 'Asking…' : `Ask ${name}`}
      </button>
      {error && <p role="alert">{error}</p>}
      {asked && (
        <p role="status">
          Asked {agentDisplayName(asked)}. What they draw appears here.{' '}
          <Link to={boldOneToOneLink(asked.id)}>Open the chat</Link>
        </p>
      )}
    </form>
  )
}
