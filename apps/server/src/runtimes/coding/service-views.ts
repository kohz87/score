import { CODING_RUNTIMES_SQL } from '../../engines/engine-of.ts'
import {
  isPersonalRuntime,
  PERSONAL_TURNS_AT_ONCE,
  WAITS_FOR_PLACE,
  type AgentDetail,
  type CodingAgent,
  type CodingModelsResponse,
  type CodingQuota,
  type CodingQuotaWindow,
  type CodingRuntime as RuntimeId,
} from '@score/contract'
import { z } from 'zod'
import { sessionOwner } from '../../domain/job-sessions.ts'
import { checkRoot } from '../../workspace/policy.ts'
import { boxView } from './agent-box/availability.ts'
import { driverFor } from './drivers.ts'
import { instructionsEtag } from './instructions.ts'
import { aliasModels, readCodexModels } from './models.ts'
import { readCodexQuota } from './quota.ts'
import { CodingRuntimeProcesses } from './service-processes.ts'
import type { ActiveRun } from './service-types.ts'
import type { CliLocator } from './cli.ts'
import {
  forgetCliSession,
  getCodingAgent,
  getCodingQuota,
  latestCodingQuota,
  listCodingAgents,
  saveCodingQuota,
  type StoredCodingAgent,
} from './store.ts'
import { turnedOff } from './cli.ts'

export class CodingRuntimeViews extends CodingRuntimeProcesses {
  /** The sentence for an agent whose engine is turned off (RT.E1): its chat settings are refused with it. */
  turnedOffReason(agentId: string): string | null {
    const agent = getCodingAgent(this.deps.db.sqlite, agentId)
    if (!agent) return null
    const driver = driverFor(agent.runtime)
    return this.deps.locator.offers(driver) ? null : turnedOff(driver)
  }

  isCodingAgent(id: string): boolean {
    return getCodingAgent(this.deps.db.sqlite, id) !== null
  }
  /**
   * 3.11.0 (owner): the command for a live session with this coding agent: its CLI's own interactive session, fresh (never
   * one Score is using), in the agent's workspace, as this user. Null when the agent, its CLI or its workspace is gone.
   */
  async interactiveCommand(
    agentId: string,
  ): Promise<{ file: string; args: string[]; cwd: string } | null> {
    const agent = getCodingAgent(this.deps.db.sqlite, agentId)
    if (!agent) return null
    const driver = driverFor(agent.runtime)
    if (!this.deps.locator.offers(driver)) return null
    const program = this.deps.locator.interactive(driver)
    if (!program) return null
    const checked = await checkRoot(agent.workspace, this.deps.policy)
    if (!checked.ok) return null
    // Started signed out, such a program opens its own sign-in, and Score starts none (RT.CC-1).
    if (
      isPersonalRuntime(agent.runtime) &&
      (await this.deps.locator.signedIn(driver)) !== 'signed_in'
    )
      return null
    return { ...program, cwd: checked.real }
  }

  agents(): StoredCodingAgent[] {
    return listCodingAgents(this.deps.db.sqlite)
  }

  /** The agent as the front end sees it, with the CLI's state. */
  async view(agent: StoredCodingAgent): Promise<CodingAgent> {
    const driver = driverFor(agent.runtime)
    const cli = await this.deps.locator.detect(driver)
    // A turned-off engine (RT.E1) says so here: the agent's page shows the server's own sentence.
    const problem =
      cli.state === 'not_supported'
        ? cli.message
        : cli.state === 'untested_version' && cli.version !== null
          ? await this.versionProblemShown(driver, cli.version)
          : null
    return {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      instructions: agent.instructions,
      instructionsEtag: instructionsEtag(agent.instructions),
      runtime: agent.runtime,
      workspace: agent.workspace,
      permission: agent.permission,
      model: agent.model,
      effort: agent.effort,
      advisorModel: agent.advisorModel,
      style: agent.style,
      quota: driver.quota,
      quotaFloorPercent: agent.quotaFloorPercent,
      maySchedule: agent.maySchedule,
      browser: agent.browser,
      desktop: agent.desktop,
      box: boxView(this.deps.boxes, agent, driver, cli.version),
      cli: {
        state: cli.state,
        version: cli.version,
        testedVersions: [...driver.testedVersions],
        problem,
      },
      heldGroups: this.heldGroups(agent.id),
      createdAt: agent.createdAt,
    }
  }

  /** The chats where these turns wait for the person, by name; '' when none does. */
  private askingIn(turns: readonly ActiveRun[]): string {
    const names = turns.map(({ turnId, agentId }) => {
      const room = this.deps.db.sqlite
        .prepare(
          'SELECT r.name, r.kind FROM message_runs m JOIN rooms r ON r.id = m.room_id WHERE m.turn_id = ?',
        )
        .get(turnId) as { name: string; kind: string } | undefined
      const { name } = getCodingAgent(this.deps.db.sqlite, agentId, true) ?? { name: agentId }
      return room?.kind === 'room' ? room.name : `your chat with ${name}`
    })
    return [...new Set(names)].join(' and ')
  }

  /** What a turn that hasn't begun waits for: a place among those of its program, or the person's answer to one before it. */
  private waitsFor(entry: ActiveRun): string | null {
    if (entry.begun) return null
    const agent = getCodingAgent(this.deps.db.sqlite, entry.agentId, true)
    if (!agent) return null
    const isPlace = this.places.isWaiting(agent.runtime, entry.runId)
    // Only one program has places (`isPersonalRuntime`), so every turn that asks is one of it.
    const asking = [...this.active.values()].filter(
      (one) => one.asking && (isPlace || one.agentId === entry.agentId),
    )
    const answer = asking.length ? `waiting for your approval in ${this.askingIn(asking)}` : ''
    if (!isPlace) return answer ? `${WAITS_FOR_PLACE}: ${answer}` : null
    const places = `${WAITS_FOR_PLACE}: ${PERSONAL_TURNS_AT_ONCE} ${driverFor(agent.runtime).label} turns run at a time`
    return answer ? `${places}, some ${answer}` : places
  }

  /** Said of an agent with a turn that waits only for others (RT.CC-1). */
  protected waitingNote(agent: StoredCodingAgent): string | null {
    for (const entry of this.active.values()) {
      const note = entry.agentId === agent.id ? this.waitsFor(entry) : null
      if (note !== null) return note
    }
    return null
  }

  private telling: Promise<unknown> = Promise.resolve()
  private tellings = 0

  /** Tells each chat what its turn waits for, where that has changed. Done when all of it was said. */
  protected async tellWaits(): Promise<void> {
    for (const entry of this.active.values()) {
      const text = this.waitsFor(entry)
      if (text === (entry.told ?? null)) continue
      entry.told = text
      this.telling = this.telling.then(() => this.sayWaits(entry, text))
    }
    await this.telling
  }

  private async sayWaits({ agentId, runId }: ActiveRun, text: string | null): Promise<void> {
    const { db, ingest, onError } = this.deps
    const room = db.sqlite
      .prepare(
        'SELECT j.room_id AS id FROM message_runs m JOIN jobs j ON j.id = m.job_id WHERE m.run_id = ?',
      )
      .get(runId) as { id: string } | undefined
    if (!room) return
    await ingest
      .submit({
        source: `coding:${agentId}`,
        identity: `waits:${runId}:${(this.tellings += 1)}`,
        apply: () => [{ type: 'typing', data: { roomId: room.id, agentId, text } }],
      })
      .catch((error: unknown) => onError?.(error))
  }

  /** Runs the turn in its place, and says in its chat what it waits for, for as long as it does. */
  protected async inPlace(
    agent: StoredCodingAgent,
    entry: ActiveRun,
    turn: () => Promise<void>,
  ): Promise<void> {
    const gaveUp = () => entry.stopBeforeStart !== undefined
    const held = this.places.hold(agent.runtime, entry.runId, gaveUp, async () => {
      entry.begun = true
      await this.tellWaits()
      await turn()
    })
    void this.tellWaits()
    await held
  }

  /** Coding agents as `AgentDetail`, so Team, Now, Flow and rooms treat them like any agent. */
  async details(): Promise<AgentDetail[]> {
    const rows = this.agents()
    const busy = new Map(
      z
        .array(z.object({ profile: z.string(), waits: z.int() }))
        .parse(
          this.deps.db.sqlite
            .prepare(
              `SELECT profile, MAX(status = 'waiting_for_approval') AS waits FROM runs
               WHERE runtime IN ${CODING_RUNTIMES_SQL} AND status IN ('queued','running','waiting_for_approval') GROUP BY profile`,
            )
            .all(),
        )
        .map((row) => [row.profile, row.waits === 1 ? 'waiting' : 'working'] as const),
    )
    return Promise.all(
      rows.map(async (agent): Promise<AgentDetail> => {
        const view = await this.view(agent)
        const driver = driverFor(agent.runtime)
        const usable = view.cli.state === 'ready' || view.cli.state === 'untested_version'
        const working = busy.get(agent.id)
        return {
          id: agent.id,
          name: agent.name,
          role: agent.role || `${driver.label} coding agent`,
          style: agent.style,
          status: !usable ? 'offline' : (working ?? 'idle'),
          activity: working ? (this.waitingNote(agent) ?? 'Running a turn') : null,
          model: {
            id: agent.model ?? 'default',
            label: agent.model ?? `${driver.label} default`,
            via: driver.label,
            fallback: null,
          },
          served: usable,
          runtime: agent.runtime,
          runtimeNote: `${driver.label} · ${driver.quota}`,
          tagline: agent.role,
          personality: { excerpt: '', source: 'SOUL.md' },
          reportsTo: null,
          worksIn: null,
          rulesFile: null,
          skills: [],
          memory: [],
          tools: [],
          helpersMax: null,
          routines: [],
          channels: [],
          permissions: [
            {
              id: 'sandbox',
              label: `Sandbox: ${agent.permission}`,
              level: agent.permission === 'full' ? 'allowed' : 'asks',
              inherited: false,
            },
          ],
        }
      }),
    )
  }

  /**
   * The meters of the CLI that just ended a turn (8.1): Claude Code's latest rate-limit record from the stream, Codex's
   * from its own log of this run. Best effort, never part of the run's outcome.
   */
  protected recordQuota(
    agent: StoredCodingAgent,
    runtime: RuntimeId,
    streamed: CodingQuotaWindow[] | null,
    threadId: string | null,
    locator: CliLocator,
  ): void {
    try {
      let windows = streamed
      let source: CodingQuota['source'] = 'turn'
      if (runtime === 'codex') {
        source = 'log'
        windows =
          threadId === null
            ? null
            : readCodexQuota(locator.childEnv().CODEX_HOME, threadId, new Date())
      }
      if (windows === null) return
      saveCodingQuota(this.deps.db.sqlite, agent.id, {
        runtime,
        seenAt: new Date().toISOString(),
        windows,
        source,
      })
    } catch (error) {
      this.deps.onError?.(error)
    }
  }

  /** The stored quota of one agent. */
  quotaOf(agent: StoredCodingAgent): CodingQuota | null {
    return getCodingQuota(this.deps.db.sqlite, agent.id)
  }

  /** The newest reading among the live agents of a runtime (the add-agent form, before any agent exists). */
  quotaOfRuntime(runtime: RuntimeId): CodingQuota | null {
    return latestCodingQuota(this.deps.db.sqlite, runtime)
  }

  /**
   * The models the form offers for a CLI (PLAN 8.5, decision 86), cached for 5 minutes unless `fresh`. Never an error:
   * anything unreadable is `none`, and the form falls back to a free-text field. Never starts a
   * program for it: Codex's list is a file, Claude Code's is a constant.
   */
  async models(runtime: RuntimeId, fresh = false): Promise<CodingModelsResponse> {
    // Before the cache, which may be from when it was on.
    if (!this.deps.locator.offers(driverFor(runtime))) return { models: [], source: 'none' }
    const cached = this.modelsCache.get(runtime)
    if (!fresh && cached && Date.now() - cached.at < 300_000) return cached.value
    let value: CodingModelsResponse = { models: [], source: 'none' }
    try {
      const driver = driverFor(runtime)
      const cli = await this.deps.locator.detect(driver)
      if (cli.state !== 'not_installed' && cli.state !== 'not_supported') {
        const aliases = aliasModels(runtime)
        if (aliases) value = aliases
        else if (runtime === 'codex')
          value = readCodexModels(this.deps.locator.childEnv().CODEX_HOME)
      }
    } catch (error) {
      this.deps.onError?.(error)
    }
    if (value.source === 'none') this.modelsCache.delete(runtime)
    else this.modelsCache.set(runtime, { at: Date.now(), value })
    return value
  }

  /** Forget the CLI session of the job a Score session key belongs to (CLI sessions are per job, PLAN 11.1b). */
  forgetRoomSession(sessionKey: string, agentId: string): void {
    const owner = sessionOwner(this.deps.db.sqlite, agentId, sessionKey)
    if (owner?.jobId && !owner.continued)
      forgetCliSession(this.deps.db.sqlite, owner.jobId, agentId)
  }
}
