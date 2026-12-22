import type { CodingAgent } from '@score/contract'
import { runtimeLabel } from '../../components/runtime-label.ts'
import { ReleaseHeld } from './ReleaseHeld.tsx'
import { turnedOffReason } from './turned-off.ts'

/** Things that stop the agent working: held programs and a CLI version that failed Score's check. Shown only when they apply. */
export function CodingAlerts({ coding }: { coding: CodingAgent }) {
  const held = coding.heldGroups.length > 0
  const turnedOff = turnedOffReason(coding)
  const broken = turnedOff === null && coding.cli.problem !== null
  if (!held && !broken && turnedOff === null) return null
  return (
    <section className="team-card" aria-label="Needs attention" data-protected="block">
      {turnedOff !== null && (
        <div role="status">
          <p className="team-muted-strong">
            <b>Turned off.</b> {turnedOff} Its history stays. You can remove the agent.
          </p>
        </div>
      )}
      {held && (
        <div role="alert">
          <p className="team-muted-strong">
            Some programs this agent started couldn’t be proven ended. Score keeps trying to stop
            them, and the agent takes no new messages until they have ended.
          </p>
          <ReleaseHeld agentId={coding.id} />
        </div>
      )}
      {broken && (
        <div role="alert">
          <p className="team-muted-strong">
            {runtimeLabel(coding.runtime) ?? coding.runtime} {coding.cli.version} can’t run:{' '}
            {coding.cli.problem} Score was tested with {coding.cli.testedVersions.join(', ')}.
          </p>
        </div>
      )}
    </section>
  )
}
