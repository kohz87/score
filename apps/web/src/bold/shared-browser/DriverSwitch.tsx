import type { LiveScreen } from '../screens/use-live-screen.ts'
import { liveView } from '../screens/use-live-screen.ts'

/** Who drives, in two halves (prototype `.seg` over the browser). The other half is the way to change it. */
export function DriverSwitch({
  live,
  onDrive,
  onGiveBack,
}: {
  live: LiveScreen
  onDrive: () => void
  onGiveBack: () => void
}) {
  const view = liveView(live)
  const you = view === 'control'
  const agents = view === 'picture'
  const { agent } = live.status ?? {}
  // Until it is known, or while another browser of yours drives, there is nothing to choose.
  const fixed = view === 'person' || view === 'checking' || Boolean(live.status?.starting)
  return (
    <div
      className="seg bold-sb-driver"
      role="group"
      aria-label="Who drives"
      data-protected="inline-flex"
    >
      <button
        type="button"
        className={agents ? 'on' : undefined}
        aria-pressed={agents}
        disabled={!you && !agents}
        onClick={() => you && onGiveBack()}
      >
        {agent ? `${agent.name} drives` : 'Agents drive'}
      </button>
      <button
        type="button"
        className={you ? 'on' : undefined}
        aria-pressed={you}
        disabled={fixed}
        onClick={() => !you && onDrive()}
      >
        You drive
      </button>
    </div>
  )
}
