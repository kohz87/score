import type { AgentDetail, AgentProfile } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useId } from 'react'
import { Link } from 'react-router'
import { boldSettingsSectionLink } from '../bold-links.ts'
import { webSearchQuery } from '../providers/web-search-queries.ts'
import { settingProblem } from '../setting-problem.ts'
import { useProfilePatch } from './profile-queries.ts'
import './screen-switch.css'

/** "Web search" of a Score agent (RT.R3-13): its own switch, and what a search goes through and costs now. */
export function WebSearchSwitch({ agent, profile }: { agent: AgentDetail; profile: AgentProfile }) {
  const setting = useQuery(webSearchQuery)
  const save = useProfilePatch(agent.id)
  const id = useId()
  const now = setting.data?.now
  return (
    <div className="bold-screen-switch" data-protected="flex">
      <label className="check">
        <input
          type="checkbox"
          role="switch"
          checked={profile.webSearch}
          disabled={save.isPending}
          aria-describedby={id}
          onChange={(event) => save.mutate({ webSearch: event.target.checked })}
        />
        <b>Web search</b>
      </label>
      <p id={id}>
        It can search the web and names the pages it found. Its search words leave this computer.
        {now && ` They go to ${now.label}. ${now.cost}`}
      </p>
      {setting.data && !now && (
        <p>
          Web search is off for every agent.{' '}
          <Link className="link" to={boldSettingsSectionLink('connections')}>
            Open Settings › Connections
          </Link>
        </p>
      )}
      {save.isError && (
        <p role="alert">{settingProblem(save.error, 'This agent is gone. It was removed.').text}</p>
      )}
    </div>
  )
}
