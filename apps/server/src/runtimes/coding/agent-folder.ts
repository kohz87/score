import { rmSync } from 'node:fs'
import { join } from 'node:path'

const AGENT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/

/** Everything Score kept for a coding agent. Only once the agent is removed and nothing of it runs. */
export function forgetAgentFolder(scoreHome: string, agentId: string): void {
  if (!AGENT_ID.test(agentId)) throw new Error('This agent’s ID can’t be the name of a folder.')
  rmSync(join(scoreHome, 'coding', agentId), { recursive: true, force: true })
}
