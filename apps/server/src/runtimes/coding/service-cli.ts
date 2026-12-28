import { realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { driverFor } from './drivers.ts'
import { isPersonalRuntime } from '@score/contract'
import { copyHold } from '../../domain/copy-holds.ts'
import { originOfTurn } from '../../domain/work/origin.ts'
import { helpMismatch } from './help-check.ts'
import { CodingRuntimeBase } from './service-base.ts'
import type { ActiveRun } from './service-types.ts'
import { getCodingAgent, type StoredCodingAgent } from './store.ts'

/** Why a turn's program isn't started after all: the cause for an executor, the sentence for the person. */
export interface LateRefusal {
  cause: string
  message: string
}

export class CodingRuntimeCli extends CodingRuntimeBase {
  /** Why this CLI may not run for this agent right now, or null. Read fresh when `fresh` (before a spawn). */
  protected async cliRefusal(
    agent: StoredCodingAgent,
    driver: ReturnType<typeof driverFor>,
    fresh: boolean,
  ): Promise<{ code: string; message: string; notice: string; cause: string } | null> {
    const cli = await this.deps.locator.detect(driver, { fresh })
    if (cli.state === 'not_supported' || cli.state === 'not_installed')
      return {
        code: 'cli_not_installed',
        message: cli.message ?? 'The CLI isn’t available.',
        notice: `${driver.label} can't run: ${cli.message ?? 'not available'}`,
        // Turned off (RT.E1) is not "not installed": an executor ends the step on it instead of trying again.
        cause: this.deps.locator.offers(driver) ? 'cli_missing' : 'engine_off',
      }
    const level = this.deps.locator.levelProblem(driver, agent.permission)
    if (level !== null)
      return {
        code: 'permission_unverified',
        message: level,
        notice: `${level} You can change it on the agent’s page, under Access.`,
        cause: 'reach_unverifiable',
      }
    // 3.15.3 (decision 157): a version newer than the tested ones runs without asking unless it is broken: the help check
    // (decision 138) is what decides, the same one orchestration steps use. A runtime without one simply runs.
    if (cli.state === 'untested_version' && cli.version !== null) {
      const problem = await this.checkVersion(driver, cli.version)
      if (problem)
        return {
          code: 'untested_cli_version',
          message: problem,
          notice: `${driver.label} ${cli.version} can't run: ${problem}`,
          cause: 'version_unchecked',
        }
    }
    return null
  }

  /**
   * Whose work a personal program may do (RT.CC-1): the person's own, and of schedules only where its agent may. Never an
   * app's or an outside request's. Null when it may.
   */
  protected originRefusal(agent: StoredCodingAgent, turnId: string): string | null {
    if (!isPersonalRuntime(agent.runtime)) return null
    const origin = originOfTurn(this.deps.db.sqlite, turnId)
    if (origin === 'person' || (origin === 'schedule' && agent.maySchedule)) return null
    const { label } = driverFor(agent.runtime)
    return origin === 'schedule'
      ? `This work was started by a schedule, and ${agent.name} may not work on schedules. You can allow it on the agent’s page, under Access.`
      : `This work was started by an app or from outside Score. ${label} works only for you, so ${agent.name} didn’t start.`
  }

  /**
   * What may have changed since the turn was admitted, read in one step as the last thing before its program is started
   * (RT.CC-1). Null: go.
   */
  protected lateRefusal(agentId: string, entry: Pick<ActiveRun, 'turnId'>): LateRefusal | null {
    const agent = getCodingAgent(this.deps.db.sqlite, agentId)
    if (!agent) return { cause: 'agent_changed', message: 'This coding agent was removed' }
    const origin = this.originRefusal(agent, entry.turnId)
    if (origin !== null) return { cause: 'origin', message: origin }
    const hold = copyHold(this.deps.db.sqlite, entry.turnId)
    if (hold === null) return null
    const message =
      'refused' in hold ? hold.refused : 'Something is being done to this chat’s copy.'
    return { cause: 'workspace_unavailable', message }
  }

  /**
   * The help check's verdict for the agent page. Lists ask often, so a failed check is remembered for a minute instead of
   * reading the help again every time; a run always checks afresh (`cliRefusal`).
   */
  protected async versionProblemShown(
    driver: ReturnType<typeof driverFor>,
    version: string,
  ): Promise<string | null> {
    const key = `${driver.runtime}@${version}`
    const seen = this.shownProblems.get(key)
    // A run may have passed the check since a transient failure was remembered.
    if (seen && Date.now() - seen.at < 60_000 && !this.checkedVersions().has(key))
      return seen.problem
    const problem = await this.checkVersion(driver, version)
    this.shownProblems.set(key, { at: Date.now(), problem })
    return problem
  }

  /** Versions Score checked itself (3.7.7), as `runtime@version`. */
  protected checkedVersions(): Set<string> {
    const rows = this.deps.db.sqlite
      .prepare('SELECT runtime, version FROM checked_cli_versions')
      .all() as { runtime: string; version: string }[]
    return new Set(rows.map((row) => `${row.runtime}@${row.version}`))
  }

  /**
   * 3.7.7 (decision 138): a version the declaration doesn't list is checked from its help text once, and remembered when
   * every flag a worker launch relies on still reads as declared. Returns why it can't be accepted, or null.
   */
  protected async checkVersion(
    driver: ReturnType<typeof driverFor>,
    version: string,
  ): Promise<string | null> {
    const check = driver.worker
    if (!check || check.versions.includes(version)) return null
    if (this.checkedVersions().has(`${driver.runtime}@${version}`)) return null
    // The version read fresh, so the help that decides belongs to the version recorded (the cached reading may be stale).
    const now = await this.deps.locator.detect(driver, { fresh: true })
    if (now.version !== version)
      return `${driver.label} changed while Score was checking it (now ${now.version ?? 'unknown'}). Try again.`
    const help = await this.deps.locator.help(driver, check.help.args)
    if (help === null)
      return `Score couldn’t read ${driver.label} ${version}’s help to check what it reads on its own, so it can’t say what a step could reach.`
    const changed = helpMismatch(help, check.help)
    if (changed)
      return `${driver.label} ${version} no longer describes ${changed} the way Score relies on, so Score can’t say what a step could reach. Score needs an update for this version.`
    this.deps.db.sqlite
      .prepare(
        'INSERT OR IGNORE INTO checked_cli_versions (runtime, version, checked_at) VALUES (?, ?, ?)',
      )
      .run(driver.runtime, version, new Date().toISOString())
    return null
  }

  /** The CLIs' own login files: an agent has no business reading them. */
  protected denyFiles(): string[] {
    const home = this.deps.policy.home
    return [
      join(home, '.claude', '.credentials*'),
      join(home, '.codex', 'auth*'),
      join(home, '.gemini', '**'),
    ]
  }

  /**
   * What no program may change, beside `denyPaths` (RT.CC-11). `settings`: Claude Code's own, which it has to read. `folders`:
   * what else the policy keeps every workspace out of. Not in `denyPaths`, which is a part of what was approved for a worker.
   */
  protected denyWrites(): { folders: string[]; settings: string[] } {
    const { home, alsoForbidden = [] } = this.deps.policy
    const env = this.deps.locator.childEnv()
    const own = [join(home, '.claude'), env['CLAUDE_CONFIG_DIR'] ?? ''].filter(Boolean)
    const others = [...alsoForbidden, env['CODEX_HOME'] ?? ''].filter(Boolean)
    return {
      folders: inBothForms(others.filter((folder) => !own.includes(folder))),
      settings: inBothForms([...own, join(home, '.claude.json')]),
    }
  }

  /** Folders the policy keeps off limits, in lexical and resolved form. */
  protected denyPaths(): string[] {
    return inBothForms(this.deps.policy.forbidden)
  }
}

function inBothForms(paths: readonly string[]): string[] {
  return paths.flatMap((path) => {
    const lexical = resolve(path)
    try {
      return [lexical, realpathSync(path)]
    } catch {
      // not created yet: only the lexical form exists
      return [lexical]
    }
  })
}
