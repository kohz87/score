import { chmodSync, lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import type { CodingPermission } from '@score/contract'
import { forbiddenForms, isInside, type RootPolicy } from '../../workspace/policy.ts'
import { agentFolder, keptFolders, type AntigravityKind } from '../confine/antigravity.ts'
import {
  boundPaths,
  confinedCommand,
  confinementProblem,
  DEFAULT_PATH,
  realResolvConf,
  type Confinement,
} from '../confine/args.ts'
import { findBwrap, type FoundBwrap } from '../confine/find-bwrap.ts'
import { probeConfinement } from '../confine/probe.ts'
import { confinementState } from '../confine/state.ts'
import { GATE_FD } from './pdeathsig-exec.ts'

// Score's own lock around a turn of Antigravity (RT.CC-4). Its "plan" mode is only a request to the model, so what an agent
// can change is decided here: the program runs in bwrap and sees its folder, itself and its sign-in. No lock, no turn.

/** What is started for a turn, by either backend. */
export interface TurnCommand {
  file: string
  args: string[]
  env: Record<string, string>
  cwd: string
  /** Opened right before the start and handed on from `FIRST_OPEN` in this order: bwrap binds these very folders. */
  open?: readonly string[]
}
/** After the gate, which both backends give the launcher. */
const FIRST_OPEN = GATE_FD + 1

export interface LockRequest {
  agentId: string
  permission: CodingPermission
  /** Its real path, already checked by the root policy. */
  workspace: string
  /** The program as the locator gave it; a stand-in is Node with a script. */
  program: { file: string; args: readonly string[] }
  /** Score's data home. */
  scoreHome: string
  /** The person's own home. */
  person: string
  policy: RootPolicy
  lang?: string | undefined
}
export type Locked = { ok: false; message: string } | { ok: true; wrap: WrapTurn }
/** Reads everything again and makes no process. Nothing is awaited in it, so it can stand right before the start. */
export type WrapTurn = (
  args: readonly string[],
) => { ok: false; message: string } | { ok: true; command: TurnCommand }

export interface LockDeps {
  find(): FoundBwrap
  /** Whether the lock was seen to hold on this computer, with the network on. */
  holds(request: LockRequest, forbidden: readonly string[]): Promise<string | null>
}

/** Per Score home: a lock that held once isn't tried again before every turn. */
const held = new Set<string>()
const REAL: LockDeps = {
  find: () => findBwrap(),
  async holds({ scoreHome }, forbidden) {
    if (confinementState().networkOn.passed || held.has(scoreHome)) return null
    const runtimeDir = process.env.XDG_RUNTIME_DIR
    const result = await probeConfinement({ home: scoreHome, forbidden, network: true, runtimeDir })
    if (!result.passed) return result.reason
    held.add(scoreHome)
    return null
  },
}

const refused = (reason: string) => ({
  ok: false as const,
  message: `Antigravity didn’t start, because Score can’t lock it into its folder: ${reason}`,
})

/**
 * Makes the agent's own folders, for this user alone. A link anywhere below Score's home is refused: what the program
 * writes would land somewhere else.
 */
function makeKept(kind: AntigravityKind, person: string): void {
  for (const { path } of keptFolders(kind, person)) {
    let at = kind.scoreHome
    for (const part of relative(kind.scoreHome, path).split(sep)) {
      at = join(at, part)
      if (!lstatSync(at, { throwIfNoEntry: false })) mkdirSync(at, { mode: 0o700 })
      const found = lstatSync(at)
      if (!found.isDirectory()) throw new Error(`${at} is a link or a file, not a folder.`)
      if (found.uid !== process.getuid?.()) throw new Error(`${at} belongs to another user.`)
    }
    chmodSync(path, 0o700)
  }
}

/** Real folders of the program: itself, or for a stand-in Node's folder and the script's. */
function shown({ file, args }: LockRequest['program']): string[] {
  const script = args[0]
  if (script === undefined) return [file]
  const folders = [dirname(file), dirname(realpathSync(script))]
  return folders.filter((folder) => !isInside('/usr', folder))
}

/** Git runs hooks and settings from here later, outside the lock. */
function gitInside(workspace: string): string[] {
  const git = join(workspace, '.git')
  return lstatSync(git, { throwIfNoEntry: false }) ? [git] : []
}

export async function lockTurn(request: LockRequest, deps: LockDeps = REAL): Promise<Locked> {
  const { permission, workspace, person } = request
  if (permission === 'full') return refused('it isn’t offered with full access.')
  const bwrap = deps.find()
  if (!bwrap.ok)
    return refused(
      `${bwrap.reason} Install the system’s package bubblewrap, then send the message again.`,
    )
  const forbidden = await forbiddenForms(request.policy)
  const broken = await deps.holds(request, forbidden)
  if (broken !== null) return refused(broken)

  return {
    ok: true,
    wrap(args) {
      try {
        const program = { ...request.program, file: realpathSync(request.program.file) }
        const antigravity = { scoreHome: realpathSync(request.scoreHome), agentId: request.agentId }
        makeKept(antigravity, person)
        const confinement: Confinement = {
          program: program.file,
          args: [...program.args, ...args],
          programFolders: shown(program),
          workspace,
          workspaceWritable: permission === 'workspace-write',
          readOnlyInside: permission === 'workspace-write' ? gitInside(workspace) : [],
          antigravity,
          // Its models are at Google, so there is no turn without the network.
          network: true,
          resolvConf: realResolvConf(),
          home: person,
          env: { PATH: DEFAULT_PATH, LANG: request.lang ?? 'C.UTF-8' },
        }
        const problem = confinementProblem(confinement, forbidden)
        if (problem !== null) return refused(problem)
        const {
          file,
          args: line,
          env,
        } = confinedCommand(bwrap.path, confinement, {
          folders: FIRST_OPEN,
        })
        const open = boundPaths(confinement)
        return { ok: true, command: { file, args: line, env, cwd: '/', open } }
      } catch (error) {
        return refused(error instanceof Error ? error.message : 'its folders can’t be read.')
      }
    },
  }
}

/** Everything Score kept for a coding agent. Only once the agent is removed and nothing of it runs. */
export const forgetAgentFolder = (scoreHome: string, agentId: string): void =>
  rmSync(agentFolder(scoreHome, agentId), { recursive: true, force: true })
