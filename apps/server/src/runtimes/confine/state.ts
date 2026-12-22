import { probeConfinement, type ProbeDeps, type ProbeResult } from './probe.ts'

export interface ConfinementState {
  networkOff: ProbeResult
  networkOn: ProbeResult
  /**
   * Whether Codex runs in the sandbox. RT.R2-11 part B sets it, once the owner's three checks have passed
   * (`scripts/codex-confinement-checks.mjs`). Until then Codex runs as before and the key screen names it.
   */
  codexConfined: boolean
}

const waiting: ProbeResult = {
  passed: false,
  reason: 'The sandbox hasn’t been tested yet.',
  checks: [],
}
const untested = (): ConfinementState => ({
  networkOff: waiting,
  networkOn: waiting,
  codexConfined: false,
})

let state = untested()
let latest = 0

/** The last results. "Not passed" until a probe has said otherwise. */
export const confinementState = (): Readonly<ConfinementState> => state

/** Tests both network settings, one after the other. Called once at start, in the background; it never rejects. */
export async function testConfinement(
  deps: Omit<ProbeDeps, 'network'>,
  probe: typeof probeConfinement = probeConfinement,
): Promise<void> {
  const mine = ++latest
  state = untested()
  for (const [name, network] of [
    ['networkOff', false],
    ['networkOn', true],
  ] as const) {
    const result = await probe({ ...deps, network })
    // A newer test has begun: an old answer must not stand over it.
    if (mine !== latest) return
    state = { ...state, [name]: result }
  }
}
