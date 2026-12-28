import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../../errors.ts'
import type { FolderRules, LongWorkSettings } from '@score/contract'
import type { ScoreDb } from '../../../db/index.ts'
import type { CliLocator } from '../cli.ts'
import { driverFor } from '../drivers.ts'
import { getCodingAgent, type StoredCodingAgent } from '../store.ts'
import { commandsOf, foldersOf } from './list-store.ts'
import { holds, type FolderRulesKeeper } from './rules.ts'
import { MOST_AT_ONCE } from './slots.ts'

const NO_UNITS =
  'This computer can’t start programs as units of systemd now, so a Stop could leave something running.'
const NOT_ASKED = {
  full: 'This agent has full access and is never asked, so the list changes nothing now.',
  'read-only': 'This agent may only read, so the list changes nothing now.',
} as const

/** The one place that writes the switches of long work. Who may call it: `http/long-work-settings.ts`, after the password. */
export function turnLongWork(
  sqlite: DatabaseSync,
  agentId: string,
  what: 'long_work' | 'long_background',
  on: boolean,
): void {
  sqlite.prepare(`UPDATE coding_agents SET ${what} = ? WHERE id = ?`).run(on ? 1 : 0, agentId)
}

type RulesShown = Pick<FolderRules, 'state' | 'triedAt'>
const NOW: Record<FolderRules['state'], string> = {
  new: 'They haven’t been tried.',
  passed: 'They were tried again, and they hold.',
  failed: 'They were tried again and don’t hold.',
  none: 'There are no checks now.',
  changed: 'They have changed.',
  gone: 'The checks are gone or switched off now.',
}

/** What the Long work card shows, and what keeps long work from being switched on (decision 245). */
export class LongSettings {
  constructor(
    private readonly deps: {
      db: ScoreDb
      locator: CliLocator
      units: () => boolean
      rules: FolderRulesKeeper
    },
  ) {}

  private agent(agentId: string): StoredCodingAgent {
    const agent = getCodingAgent(this.deps.db.sqlite, agentId)
    if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
    return agent
  }

  /** All but the folder's rules, in sentences. */
  private async missing({ runtime }: StoredCodingAgent): Promise<string[]> {
    const { locator, units } = this.deps
    const driver = driverFor(runtime)
    if (!driver.long) return [`Long work isn’t there for ${driver.label} yet.`]
    const { version, message } = await locator.detect(driver)
    const ready = version !== null && driver.long.versions.includes(version)
    return [
      ...(version === null ? [message ?? `${driver.label} isn’t installed.`] : []),
      ...(version !== null && !ready
        ? [
            `Not ready yet: long work wasn’t checked with ${driver.label} ${version}, only with ${driver.long.versions.join(', ')}.`,
          ]
        : []),
      ...(units() ? [] : [NO_UNITS]),
    ]
  }

  async view(agentId: string): Promise<LongWorkSettings> {
    const missing = await this.missing(this.agent(agentId))
    // Read after the wait: a switch may have moved meanwhile.
    const agent = this.agent(agentId)
    const { db, rules } = this.deps
    const own = rules.read(agent.workspace)
    const { permission } = agent
    return {
      offered: driverFor(agent.runtime).long !== undefined,
      on: agent.longWork,
      paused: agent.longWork && !holds(own),
      ...{ background: agent.longBackground, mostAtOnce: MOST_AT_ONCE, missing, rules: own },
      ...{ commands: commandsOf(db.sqlite, agentId), folders: foldersOf(db.sqlite, agentId) },
      listNote: permission === 'workspace-write' ? null : NOT_ASKED[permission],
    }
  }

  async tryRules(agentId: string): Promise<FolderRules> {
    const agent = this.agent(agentId)
    if (!driverFor(agent.runtime).long)
      throw new HttpError(422, 'unsupported', 'Long work isn’t there for this agent yet.')
    return this.deps.rules.try(agent.workspace)
  }

  /** Throws with what is missing. Asked again in the write itself, for the folder's rules. */
  async mayTurnOn(agentId: string, shown: RulesShown): Promise<void> {
    const [missing] = await this.missing(this.agent(agentId))
    if (missing !== undefined) throw new HttpError(422, 'not_ready', missing)
    this.rulesHold(agentId, shown)
  }
  /** `shown`: what the person had before them. A yes to that isn't one to anything else. */
  rulesHold(agentId: string, shown: RulesShown): void {
    const rules = this.deps.rules.read(this.agent(agentId).workspace)
    if (rules.state !== shown.state || rules.triedAt !== shown.triedAt)
      throw new HttpError(
        ...([409, 'conflict'] as const),
        `The folder’s rules aren’t as this window showed them. ${NOW[rules.state]} Look again before you switch this on.`,
      )
    // Without the checks it had: the person says so, with the password.
    if (!holds(rules) && rules.state !== 'gone')
      throw new HttpError(422, 'not_ready', 'Try the folder’s rules first. They have to hold.')
  }
  /** In the write that switches it on, after the password: a folder whose checks are gone is one without checks from now on. */
  goOnWithout(sqlite: DatabaseSync, agentId: string): void {
    this.deps.rules.goOnWithout(sqlite, this.agent(agentId).workspace)
  }
}
