import { useId } from 'react'
import { agentDisplayName } from '../bold-agents.ts'
import type { TeamChoice } from '../room/team-choice.tsx'
import { NOT_OFFERED, type AgentChoice, type Wizard } from './wizard-model.ts'

/** "Who gets this?" (RT.U3-16): one agent, in its own chat, or a team with its lead. Nobody else ever gets the calls. */
export function TriggerTarget({
  wizard,
  teams,
  agents,
  onChange,
}: {
  wizard: Wizard
  teams: TeamChoice
  agents: AgentChoice
  onChange: (change: Partial<Wizard>) => void
}) {
  const group = useId()
  const first = teams.teams[0]
  const teamId = wizard.teamRoomId ?? first?.id ?? ''
  const teamHere = teams.teams.some((team) => team.id === teamId)
  const agentHere = agents.offered.some((agent) => agent.id === wizard.agentId)
  const choices = [
    ['agent', 'One agent', 'Each call is a job of its own in that agent’s chat.'],
    ['team', 'A team', 'Each call is a job in the team’s chat. Its lead takes it.'],
  ] as const
  return (
    <>
      <fieldset className="bold-trigger-modes">
        <legend>Who gets this?</legend>
        {choices.map(([to, label, hint]) => (
          <label key={to} className="bold-trigger-mode">
            <input
              type="radio"
              name={group}
              value={to}
              checked={wizard.to === to}
              onChange={() => onChange({ to, problem: '' })}
            />
            <span>
              <b>{label}</b>
              <span className="small muted">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {wizard.to === 'agent' && (
        <label>
          <span>Agent</span>
          <select
            className="field"
            aria-describedby={agents.left > 0 ? `${group}-left` : undefined}
            value={agentHere ? wizard.agentId! : ''}
            onChange={(event) => onChange({ agentId: event.target.value, problem: '' })}
          >
            {!agentHere && (
              <option value="" disabled>
                Choose an agent
              </option>
            )}
            {agents.offered.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agentDisplayName(agent)}
              </option>
            ))}
          </select>
        </label>
      )}
      {wizard.to === 'agent' && agents.left > 0 && (
        <span id={`${group}-left`} className="small muted">
          {NOT_OFFERED}
        </span>
      )}
      {wizard.to === 'team' && (teams.several || (first && !teamHere)) && (
        <label>
          <span>Starts jobs in</span>
          <select
            className="field"
            value={teamHere ? teamId : ''}
            onChange={(event) =>
              onChange({
                teamRoomId: event.target.value === first!.id ? null : event.target.value,
                problem: '',
              })
            }
          >
            {!teamHere && (
              <option value="" disabled>
                Choose a team
              </option>
            )}
            {teams.teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}
