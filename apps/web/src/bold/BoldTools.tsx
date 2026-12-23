import { Link } from 'react-router'
import { useConnections } from '../routes/settings/settings-queries.ts'
import { BoldTriggers } from './BoldTriggers.tsx'
import { TeamSkills } from './skills/TeamSkills.tsx'

/** PLAN 11.9a: Settings › Tools and triggers: triggers use contract §17; tool servers are on the Connectors page.
 *  RT.R4-10: the team's skills stand here too. */
export function BoldTools() {
  const connections = useConnections()
  const appSuggestions = connections.data?.toolServers.map((server) => server.label) ?? []
  return (
    <div className="bold-tools">
      <h2 id="settings-tools">Tools and triggers</h2>
      <p className="small muted">
        Apps your agents use are on the{' '}
        <Link className="link" to="/b/connectors">
          Connectors
        </Link>{' '}
        page.
      </p>

      <TeamSkills />
      <BoldTriggers appSuggestions={appSuggestions} />
    </div>
  )
}
