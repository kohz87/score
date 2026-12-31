import { rmSync } from 'node:fs'
import { turnFolder } from '../../domain/turn-folder.ts'
import { withFiles } from '../../domain/attachment-input.ts'
import { programWorksIn } from '../../domain/connector-sign-in/outside-files.ts'
import { runWorksIn } from '../../domain/copy-holds.ts'
import { onlyMissed, turnFiles, type StartingTurn } from '../../domain/turn-pictures.ts'
import type { OrchestrationOwner } from '../../domain/orchestration/owner.ts'
import { spawnCli, SpawnRecordError, type CliRun, type StopReason } from './process.ts'
import { oneLine, type ActiveRun, type Attempt } from './service-types.ts'
import type { LateRefusal } from './service-cli.ts'
import { CodingRuntimeDelivery } from './service-delivery.ts'
import type { StoredCodingAgent } from './store.ts'
import type { CodingEvent, LineParser } from './types.ts'
import type { UnitBackend } from './unit-backend.ts'
import type { ProgramInput } from './coding-socket.ts'
import type { Deadline } from './supervisor.mjs'

/** How long a program that works long has to stop by itself what it started, before it is signalled. */
const POLITE_MS = 1_500

interface AttemptLaunchInput {
  entry: ActiveRun
  agent: StoredCodingAgent
  attempt: number
  command: { file: string; args: string[]; env: Record<string, string>; cwd: string; stdin: string }
  parser: LineParser
  retainedBytes: () => number
  deadline: Deadline
  /** Long work: gets the program's input, which stays open. */
  long?: ((input: ProgramInput) => void) | undefined
  preparedPolicyId: string | undefined
  owner: OrchestrationOwner | undefined
  stopCause: (reason: StopReason) => string
  onEvent: (event: CodingEvent) => Promise<void>
}

export abstract class CodingRuntimeLaunch extends CodingRuntimeDelivery {
  /**
   * The folder a chat turn of this agent works in: the one the person had open in Code when they wrote (RT.U4-13), else the
   * room's project (3.20.0), each only while the agent is in that project, else the agent's own. Null: the message is about a
   * project that the agent is no longer in, and in another folder it would be about other files. It only names a folder: both
   * callers (admission and launch) run the result through `checkRoot`.
   */
  protected workspaceFor(agent: StoredCodingAgent, turnId: string): string | null {
    const { sqlite } = this.deps.db
    const turn = sqlite
      .prepare('SELECT room_id, parent_message_id FROM message_runs WHERE turn_id = ?')
      .get(turnId) as { room_id: string; parent_message_id: string } | undefined
    if (!turn) return agent.workspace
    const folder = turnFolder(sqlite, {
      ...{ agentId: agent.id, roomId: turn.room_id, messageId: turn.parent_message_id },
    })
    return 'left' in folder ? null : (folder.path ?? agent.workspace)
  }

  /** Saves the files of a turn's messages where it works, as it starts; the app has what that takes. */
  keepFiles: ((turn: StartingTurn) => Promise<void>) | undefined

  /**
   * The turn works here from now on, and the files of its messages lie here. Answers with what the person is told when nothing is
   * left to answer: a message of pictures alone, none of which could be given (decision 271).
   */
  protected async beginsIn(
    entry: ActiveRun,
    folder: string,
    jobId: string | null,
  ): Promise<string | null> {
    const { db } = this.deps
    const { turnId, agentId } = entry
    db.tx((sqlite) => {
      runWorksIn(sqlite, turnId, folder)
      if (jobId) programWorksIn(sqlite, { jobId, folder, agentId })
    })
    if (entry.owner) return null
    await this.keepFiles?.({ turnId, agentId, folder })
    return db.read((sqlite) => onlyMissed(sqlite, turnId))
  }

  /** The person's pictures as files, and what the agent is told: every word as it was stored, then where its files are now. */
  protected filesOf(entry: ActiveRun, input: string): { pictures: string[]; message: string } {
    const files = entry.owner ? [] : turnFiles(this.deps.db.sqlite, entry.turnId)
    const pictures = files.flatMap(({ picture, path }) => (picture && path ? [path] : []))
    return { pictures, message: withFiles(input, files) }
  }

  protected jobOf(turnId: string): string | null {
    const row = this.deps.db.sqlite
      .prepare('SELECT job_id FROM message_runs WHERE turn_id = ?')
      .get(turnId) as { job_id: string } | undefined
    return row?.job_id ?? null
  }

  /** Why an owned run ended before any launch was requested, for its executor (7.7b §6). The first reason stays. */
  protected recordRefusal(runId: string, cause: string, detail: string | null): void {
    try {
      this.deps.db.sqlite
        .prepare(
          'INSERT OR IGNORE INTO coding_refusals (run_id, cause, detail, at) VALUES (?, ?, ?, ?)',
        )
        .run(runId, cause, detail === null ? null : oneLine(detail, 300), new Date().toISOString())
    } catch (error) {
      this.deps.onError?.(error)
    }
  }

  protected async execute(
    entry: ActiveRun,
    admitted: StoredCodingAgent,
    input: string,
    job: string | null,
    model: string | null,
  ): Promise<void> {
    // The owner's instructions file (Claude Code) lives only as long as the run.
    const temporary: string[] = []
    try {
      await this.executeRun(temporary, entry, admitted, input, job, model)
    } finally {
      entry.endAsks?.()
      entry.long?.end()
      await entry.endScreen?.()
      entry.endMemory?.()
      await entry.endBox?.().catch((error: unknown) => this.deps.onError?.(error))
      for (const file of temporary) rmSync(file, { force: true })
    }
  }

  protected requestStop(entry: ActiveRun, reason: StopReason): void {
    // Asked first, it can end its commands itself. A restart of Score doesn't wait for that.
    const politely = entry.long !== undefined && reason !== 'shutdown'
    if (entry.process) {
      entry.process.stop(reason, politely ? POLITE_MS : 0)
      if (politely) entry.long?.stop()
    } else {
      entry.stopBeforeStart ??= reason
      this.places.look()
    }
  }

  protected abstract executeRun(
    temporary: string[],
    entry: ActiveRun,
    admitted: StoredCodingAgent,
    input: string,
    job: string | null,
    model: string | null,
  ): Promise<void>

  protected async launchAttempt(
    unit: UnitBackend | undefined,
    input: AttemptLaunchInput,
  ): Promise<Attempt> {
    const {
      entry,
      agent,
      attempt,
      command,
      parser,
      retainedBytes,
      deadline,
      long,
      preparedPolicyId,
      owner,
      stopCause,
      onEvent,
    } = input
    let outcome: Attempt
    if (unit) {
      const late: { found: LateRefusal | null } = { found: null }
      const unitRun = unit.launch({
        agentId: agent.id,
        runtime: agent.runtime,
        runId: entry.runId,
        turnId: entry.turnId,
        generation: attempt,
        command,
        parser,
        retainedBytes,
        onEvent,
        deadline,
        ...(long ? { long } : {}),
        graceMs: this.deps.graceMs ?? 5_000,
        authorised: owner
          ? () => true
          : () =>
              !entry.stopBeforeStart &&
              !this.closed &&
              !this.hasUnresolvedGroup(agent.id) &&
              // A unit takes a while to start, and the program only starts after this answer.
              (late.found = this.lateRefusal(agent.id, entry)) === null,
        ...(owner
          ? {
              launchId: owner.launchId,
              owner: {
                orchestrationId: owner.orchestrationId,
                attemptId: owner.attemptId,
                generation: owner.generation,
              },
              ...(preparedPolicyId === undefined ? {} : { preparedPolicyId }),
              authorise: (
                prepared: Parameters<OrchestrationOwner['authorise']>[0],
                journal: Parameters<OrchestrationOwner['authorise']>[1],
              ) => {
                // The runtime's own reasons first, then the executor's decision (inside the critical section).
                if (entry.stopBeforeStart)
                  return { allowed: false as const, cause: stopCause(entry.stopBeforeStart) }
                if (this.closed) return { allowed: false as const, cause: 'restart' }
                if (this.hasUnresolvedGroup(agent.id))
                  return { allowed: false as const, cause: 'hold' }
                late.found = this.lateRefusal(agent.id, entry)
                if (late.found) return { allowed: false as const, cause: late.found.cause }
                return owner.authorise(prepared, journal)
              },
            }
          : {}),
      })
      // Stop must wait for proof from here on: the unit may be starting.
      entry.launched = true
      entry.process = unitRun
      if (entry.stopBeforeStart) unitRun.stop(entry.stopBeforeStart)
      const done = await unitRun.done
      entry.process = undefined
      const exec = done.reasons.includes('supervisor-error:spawn')
      outcome = {
        exitCode: done.exitCode,
        signal: done.signal,
        stopped: done.stopped,
        stderr: done.stderr,
        spawnError: exec
          ? done.stderr.startsWith('pdeathsig-exec: cannot run')
            ? 'exec_failed'
            : 'spawn_failed'
          : done.exitCode === 127 && done.stderr.startsWith('pdeathsig-exec: cannot run')
            ? 'exec_failed'
            : null,
        leftovers: done.leftovers,
        groupGone: done.proven,
        complete: done.complete,
        refusal: done.refusal === null ? null : (late.found?.message ?? done.refusal),
        reasons: done.reasons,
        launchId: done.launchId,
        refusalCause: done.refusalCause,
      }
    } else {
      let ingestFailed = false
      const spawnOptions: Parameters<typeof spawnCli>[0] = {
        ...command,
        onSpawn: (pid) => {
          this.recordProcess(entry.runId, pid)
          entry.launched = true
        },
        onMembers: (members) => this.recordMembers(entry.runId, members),
        onMembersError: (error) => this.deps.onError?.(error),
        // Every stop path of the group goes through one recording hook, before anything is signalled.
        onStop: (cause) => this.deps.onStop?.(cause),
        onStopError: (error) => this.deps.onError?.(error),
        parser,
        // Long work has no deadline and never comes here (`wayOf`).
        maxMs: Math.max(1, Number(deadline) - Date.now()),
        graceMs: this.deps.graceMs ?? 5_000,
        onEvent: (event) =>
          onEvent(event).catch((error: unknown) => {
            ingestFailed = true
            this.deps.onError?.(error)
          }),
      }
      let run: CliRun
      try {
        run = (this.deps.spawn ?? spawnCli)(spawnOptions)
      } catch (error) {
        // The process is already being killed: report nothing until it is proven gone.
        if (error instanceof SpawnRecordError) {
          await error.terminated.catch(() => false)
          throw error.original
        }
        throw error
      }
      entry.process = run
      if (entry.stopBeforeStart) entry.process.stop(entry.stopBeforeStart)
      const done = await run.done
      entry.process = undefined
      outcome = {
        exitCode: done.exitCode,
        signal: done.signal,
        stopped: done.stopped,
        stderr: done.stderr,
        spawnError: done.spawnError,
        leftovers: done.leftovers,
        groupGone: done.groupGone,
        // A partial last line, a read error or a dropped record is loss, as for the supervised unit.
        complete: !ingestFailed && done.streamComplete,
        refusal: null,
        reasons: [...(ingestFailed ? ['ingest-failure'] : []), ...done.streamLoss],
        launchId: null,
        refusalCause: null,
      }
    }
    return outcome
  }
}
