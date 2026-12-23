import type { AgentProfile, SandboxKind } from '@score/contract'
import type { PlaceChange } from './place-queries.ts'

// The three settings that say what a Score agent's commands can reach, and what a change of them needs (RT-runtime.md 7.3,
// 7.4; contract section 24).

export type Place = Pick<AgentProfile, 'sandbox' | 'network' | 'workspace'>
export const placeOf = ({ sandbox, network, workspace }: AgentProfile): Place => ({
  sandbox,
  network,
  workspace,
})

export const RUNS_IN: Record<SandboxKind, string> = {
  docker: 'Docker',
  local: 'This computer',
}
export const RUNS_IN_NOTE: Record<SandboxKind, string> = {
  docker: 'Each command gets a new container. Only the folder stays.',
  local:
    'Each command gets a new sandbox on this computer. It has the programs under /usr, but not your home folder, your Git identity or your logins.',
}
export const NETWORK_NOTE = {
  off: 'Commands reach no network. Opening a web page is a tool of its own and doesn’t depend on this.',
  on: 'Commands reach the whole network: the internet, this computer’s own services and every machine in your home or office network.',
}
export const FOLDER_WARNING =
  'Commands in this folder can change its Git settings and scripts. Look at what changed before you run Git, install or build here yourself.'
/** What a new agent may do without a question, said before it is added (RT.U1-24a; the table of RT-runtime.md 7.2). */
export const FOLDER_RIGHTS =
  'Without asking, it can read, write and edit files in its folder, and run commands there that raise no warning. Commands run in a sandbox without network. You can change this later on its page, under Where it works.'
/** The same once more, when it is there. */
export const FOLDER_RIGHTS_SHORT =
  'Without asking, it can change files there and run commands that raise no warning, without network.'
export const RESETS = 'Questions you allowed for this job will be asked again.'

/** Only what changed. The server ends the grants of the agent when one of these changes. */
export function placeChange(from: Place, to: Place): PlaceChange | null {
  const change: PlaceChange = {}
  if (to.sandbox !== from.sandbox) change.sandbox = to.sandbox
  if (to.network !== from.network) change.network = to.network
  if (to.workspace !== from.workspace) change.workspace = to.workspace
  return Object.keys(change).length > 0 ? change : null
}
/** The contract asks for it with these two values, and for another folder of an agent whose commands run on this computer. */
export const needsPassword = (from: Place, change: PlaceChange | null) =>
  change?.sandbox === 'local' ||
  change?.network === true ||
  (typeof change?.workspace === 'string' && (change.sandbox ?? from.sandbox) === 'local')
