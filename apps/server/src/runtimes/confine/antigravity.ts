import { join } from 'node:path'
import { isInside } from '../../workspace/policy.ts'

// The one fixed kind of confinement for Antigravity (RT.CC-4). The program must find its own sign-in, so the person's own
// folder of it is shown read-only: what it could change there would hold for the person's terminal too. Over the few folders
// it has to write in lie folders of this one Score agent, so no agent sees the person's conversations or another agent's.

export interface AntigravityKind {
  /** Score's own data home, its own real path. */
  scoreHome: string
  agentId: string
}

/** Antigravity's folder in a person's home: its sign-in, settings, plugins and MCP list. */
export const OWN_FOLDER = '.gemini'
const PROGRAM_FOLDER = 'antigravity-cli'
/** Found by trying (agy 1.6.3): without one of these a turn fails, and it needs no other. */
const WRITTEN = ['brain', 'conversations', 'log', 'presence', 'implicit', 'crashes'] as const
const AGENT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/

/** What Score keeps for one coding agent. */
export function agentFolder(scoreHome: string, agentId: string): string {
  if (!AGENT_ID.test(agentId)) throw new Error('This agent’s ID can’t be the name of a folder.')
  return join(scoreHome, 'coding', agentId)
}

/** The places in a person's home that Antigravity writes in. It makes them when it is first started. */
export const mountPoints = (home: string): string[] =>
  WRITTEN.map((name) => join(home, OWN_FOLDER, PROGRAM_FOLDER, name))

/** Each folder of the agent, and the place in the person's home that it covers. */
export const keptFolders = (
  { scoreHome, agentId }: AntigravityKind,
  home: string,
): { path: string; place: string }[] =>
  WRITTEN.map((name) => ({
    path: join(agentFolder(scoreHome, agentId), 'gemini', name),
    place: join(home, OWN_FOLDER, PROGRAM_FOLDER, name),
  }))

interface Asked {
  kind: AntigravityKind
  /** The person's own home: the program finds its folder by it. */
  home: string
  workspace: string
  programFolders: readonly string[]
}

/** Why this must not be started, or null. `walls` are the folders no program may see, in all their forms. */
export function antigravityProblem(
  { kind, home, workspace, programFolders }: Asked,
  walls: readonly string[],
  realPath: (path: string) => string | null,
): string | null {
  if (!AGENT_ID.test(kind.agentId)) return 'This agent’s ID can’t be the name of a folder.'
  const own = join(home, OWN_FOLDER)
  const kept = keptFolders(kind, home)
  for (const path of [home, own, ...kept.map(({ place }) => place)]) {
    const real = realPath(path)
    if (real === null)
      return `Antigravity hasn’t made all of its own folders yet (${path} is missing). Start agy once in a terminal, then send the message again.`
    if (real !== path)
      return `${path} is reached through a link, so Score can’t lock Antigravity in. Put the folder itself there, then send the message again.`
  }
  for (const { path } of kept)
    if (realPath(path) !== path) return `${path} doesn’t exist, or is reached through a link.`
  const touches = (a: string, b: string) => isInside(a, b) || isInside(b, a)
  for (const path of [workspace, ...programFolders])
    if (touches(path, own) || touches(path, kind.scoreHome))
      return `${path} holds or lies in the folder of Antigravity’s sign-in or Score’s own.`
  if ([kind.scoreHome, ...walls].some((wall) => wall !== own && touches(wall, own)))
    return `${own} holds or lies in another folder that programs must not see.`
  return null
}
