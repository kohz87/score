import type { AgentSummary, HomeSent } from '@score/contract'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { Markdown } from '../../routes/chat/Markdown.tsx'
import { agentDisplayName, agentNameColor } from '../bold-agents.ts'
import { boldOneToOneLink } from '../bold-links.ts'
import { Mark } from './WorkCard.tsx'

const WORDS = { waiting: 'is next…', working: 'is on it…', failed: 'gave no answer.' } as const

/** What the person wrote from Home to another agent, and its answer. Both stand in that agent's own chat. */
export function SentItem({ sent, agents }: { sent: HomeSent; agents: AgentSummary[] }) {
  const agent = agents.find(({ id }) => id === sent.agentId)
  const name = agent ? agentDisplayName(agent) : sent.agentId
  const chat = (
    <Link className="bold-home-open" to={boldOneToOneLink(sent.agentId)}>
      Open chat<span className="bold-sr-only"> with {name}</span>
    </Link>
  )
  return (
    <section
      className="bold-home-sent"
      aria-label={`You and ${name}, in your own chat`}
      data-sent={sent.messageId}
    >
      <div className="bold-home-mine">
        <span className="bold-home-quiet">To {name}</span>
        <Markdown text={sent.text} />
      </div>
      <div className="bold-home-theirs">
        {agent && <AgentGlyph agent={agent} size="sm" decorative />}
        <div className="bold-home-words" role="status">
          <strong style={agent && { color: agentNameColor(agent) }}>{name}</strong>
          {sent.answer !== null ? (
            <Markdown text={sent.answer} />
          ) : sent.state === 'answered' ? (
            <p className="bold-home-state">
              <Mark mark="done" /> answered in your own chat.
            </p>
          ) : (
            <p className="bold-home-state">
              {sent.state === 'working' && <Mark mark="busy" />} {WORDS[sent.state]}
            </p>
          )}
          {chat}
        </div>
      </div>
    </section>
  )
}
