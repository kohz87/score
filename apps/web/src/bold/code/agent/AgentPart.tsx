import type { FolderKey } from '../tabs-model.ts'
import { Link } from 'react-router'
import { AgentGlyph } from '../../../components/AgentGlyph.tsx'
import { LoadProblem } from '../../../components/LoadProblem.tsx'
import { runtimeLabel } from '../../../components/runtime-label.ts'
import { agentDisplayName } from '../../bold-agents.ts'
import { boldOneToOneLink, boldSettingsSectionLink } from '../../bold-links.ts'
import { AgentTalk } from './AgentTalk.tsx'
import type { Screen, Shown } from './on-screen.ts'
import type { Asked, Offered } from './use-asked.ts'
import './code-agent.css'

export interface AgentPartProps {
  folder: FolderKey
  asked: Asked
  shown: Shown
  screen: Screen
  /** Saves the text of the file that is open; null when there is nothing to save, or it can't be. */
  onSave: (() => void) | null
  /** The file that is open has a text that isn't saved. */
  unsaved: boolean
  /** The person pressed to write here. */
  writes: boolean
  /** The box has the keyboard. */
  onWrites: () => void
}

const nameWithProgram = ({ agent }: Offered) =>
  `${agentDisplayName(agent)} · ${runtimeLabel(agent.runtime) ?? 'Hermes'}`

/** The first part of the side: an agent that works in this folder, and the same talk with it as under Chats (RT.U4-13). */
export function AgentPart(props: AgentPartProps) {
  const { asked, folder } = props
  const { offered, one, query } = asked
  if (!one)
    return query.isError ? (
      <LoadProblem
        className="code-agent-none"
        error={query.error}
        what="who works in this folder"
        onRetry={() => void query.refetch()}
      />
    ) : query.isPending ? (
      <p className="code-agent-none" role="status">
        One moment…
      </p>
    ) : (
      <Nobody isProject={folder.startsWith('project:')} />
    )
  const { agent } = one
  return (
    <div className="code-agent">
      <div className="code-agent-head">
        <AgentGlyph agent={agent} size="sm" bare decorative />
        <select
          className="code-select"
          aria-label="Agent"
          value={agent.id}
          onChange={(event) => asked.choose(event.target.value)}
        >
          {offered.map((each) => (
            <option key={each.agentId} value={each.agentId}>
              {nameWithProgram(each)}
            </option>
          ))}
        </select>
        <span className="code-gap" />
        <Link className="code-pill" to={boldOneToOneLink(agent.id)}>
          Open in Chats
        </Link>
      </div>
      <AgentTalk key={agent.id} {...props} one={one} />
    </div>
  )
}

function Nobody({ isProject }: { isProject: boolean }) {
  return isProject ? (
    <p className="code-agent-none">
      Nobody to ask here yet.{' '}
      <Link className="link" to={boldSettingsSectionLink('workspaces')}>
        Put a coding agent in this project
      </Link>
      , and you can ask it here.
    </p>
  ) : (
    <p className="code-agent-none">The agent of this folder can’t be asked now.</p>
  )
}
