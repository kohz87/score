import { take, type Allowed } from './allowed.ts'
import { askSandbox } from './file-tools.ts'
import type { Sandbox } from './sandbox.ts'
import { toolText } from './tool-text.ts'

const RULES = 'AGENTS.md'

/** The one call that reads the workspace's rules; `allowRulesRead` of the gate allows exactly this. */
export const RULES_CALL = {
  tool: 'read_file',
  path: RULES,
  offset: 1,
  limit: Number.MAX_SAFE_INTEGER,
} as const

/** `text`: null when there are none. `problem`: what the prompt says instead. */
export interface WorkspaceRules {
  text: string | null
  problem: string | null
}

/**
 * `AGENTS.md` in the workspace's root, without keys and at most 64 KB, once per turn. The turn goes on whatever happens
 * here.
 */
export async function readWorkspaceRules(
  sandbox: Sandbox,
  redactKeys: (text: string) => string,
  allowed: Allowed,
  signal: AbortSignal,
): Promise<WorkspaceRules> {
  const call = take(allowed)
  if (call.tool !== 'read_file' || call.path !== RULES)
    throw new Error('This permission is not for the workspace rules')
  const { offset, limit } = RULES_CALL
  const answer = await askSandbox(
    sandbox,
    allowed,
    { op: 'read', path: RULES, offset, limit },
    signal,
  )
  if (answer.ok) return { text: toolText(answer.content, redactKeys) || null, problem: null }
  if (answer.code === 'not_found') return { text: null, problem: null }
  return { text: null, problem: "The workspace rules couldn't be read." }
}
