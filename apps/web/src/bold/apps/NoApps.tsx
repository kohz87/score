import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useStreamQuery } from '../../data/query-client.ts'
import { agentsQuery } from '../../routes/chat/queries.ts'
import { useTurnedOffAgents } from '../../routes/team/turned-off.ts'
import { agentDisplayName, canTalkTo } from '../bold-agents.ts'
import { boldAddAgentLink, boldChatLink } from '../bold-links.ts'
import { createDirectChat } from '../direct/direct-queries.ts'

/** The empty Apps page: how an app is made, and a new chat with the first agent that can answer to ask for one. */
export function NoApps() {
  const navigate = useNavigate()
  const { data: agents = [], status } = useStreamQuery(agentsQuery)
  const turnedOff = useTurnedOffAgents(agents)
  const ready = agents.filter(canTalkTo)
  const agent = ready.find((one) => !turnedOff.has(one.id)) ?? ready[0]
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function open(agentId: string) {
    setBusy(true)
    setFailed(false)
    try {
      navigate(boldChatLink(agentId, (await createDirectChat(agentId)).id))
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }
  return (
    <div className="page-empty">
      <p>Ask an agent for a page, then press Save as app.</p>
      {status === 'success' && agents.length === 0 ? (
        <Link className="btn primary" to={boldAddAgentLink()}>
          Add your first agent
        </Link>
      ) : (
        <button
          type="button"
          className="btn primary"
          title={agent && `New chat with ${agentDisplayName(agent)}`}
          disabled={!agent || busy}
          onClick={() => void open(agent!.id)}
        >
          {busy ? 'Starting…' : 'New chat'}
        </button>
      )}
      {failed && <p role="alert">Couldn’t start a chat. Try again.</p>}
    </div>
  )
}
