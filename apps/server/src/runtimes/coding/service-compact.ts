import { randomUUID } from 'node:crypto'
import { assertAgentAdmits } from '../../domain/agent-lifecycle.ts'
import {
  beginCompaction,
  chatOfSession,
  chatSize,
  shorteningOfRun,
  type ChatOfAgent,
} from '../../domain/coding-context.ts'
import { copyKey, heldCopies } from '../../domain/copy-holds.ts'
import { readRun, runDraft } from '../../domain/engine/run-records.ts'
import { pausedNote } from '../../domain/work/paused.ts'
import { capabilitiesOf } from '../../engines/engine-of.ts'
import type { AgentEngine, SizeReading } from '../../engines/registry.ts'
import { HttpError } from '../../errors.ts'
import { redactBounded } from '../../redact.ts'
import { promptLine } from '../../visible-text.ts'
import { checkRoot } from '../../workspace/policy.ts'
import { sizeSaid } from './context-records.ts'
import { driverFor } from './drivers.ts'
import { launchEnv } from './launch-env.ts'
import { stoppedInfo } from './outcome-info.ts'
import type { StopReason } from './process.ts'
import { writeSettings } from './run-files.ts'
import { CodingRuntimeStops } from './service-stops.ts'
import {
  folderNote,
  oneLine,
  refusesResume,
  UNRESOLVED_NOTE,
  type ActiveRun,
} from './service-types.ts'
import { cliSessionFor, getCodingAgent, type StoredCodingAgent } from './store.ts'
import {
  eventObservation,
  newTranslation,
  runningObservation,
  translationBytes,
  type TerminalInfo,
} from './translate.ts'
import type { CodingEvent } from './types.ts'

type CompactSessionResult = Awaited<ReturnType<NonNullable<AgentEngine['compactSession']>>>

/** What Claude Code says of a chat that has nothing to sum up yet (2.1.358). */
const TOO_SHORT = /^Not enough messages to compact/i
const SAID_CHARS = 300

type Failed = Extract<CompactSessionResult, { status: 'failed' }>
const failed = (why?: string, reason: Failed['reason'] = 'compact_failed'): Failed => ({
  ...{ status: 'failed', reason },
  ...(why ? { why } : {}),
})

/** What the page is told when it was stopped: only a person's Stop is one, for all else there is a reason. */
export const stoppedAnswer = (reason: StopReason, turnMs: number): Failed =>
  reason === 'user'
    ? { ...failed(), stopped: true }
    : failed(
        reason === 'timeout'
          ? `Score stopped it after ${Math.round(turnMs / 60_000)} minutes.`
          : reason === 'output_limit'
            ? 'Score stopped it, because Claude Code wrote too much.'
            : 'Score was closed in the meantime.',
      )

/**
 * The person's words as one line behind the program's command, without what nobody sees. An @ straight before a name can make the
 * program read that file, so a space goes in between: "@/notes/plan.md" becomes "@ /notes/plan.md".
 */
const keepWords = (keep: string): string => promptLine(keep).replace(/@(?=\S)/g, '@ ')

interface Sums extends ChatOfAgent {
  session: string
  /** Where its last turn worked: the program keeps its chats by folder. */
  folder: string
  model: string | null
  words: string
}

/** What one start of the program told. */
interface Heard {
  shortened: boolean
  refused: { said: string | null } | null
  result: Extract<CodingEvent, { kind: 'result' }> | null
}

/**
 * "Compact now": a run of its own in the line of the agent, so messages wait for it and it can be stopped. It starts the program
 * once with its own command `/compact`, only looking, and never as a part of a turn.
 */
export class CodingRuntimeCompaction extends CodingRuntimeStops {
  /** The engine's `sessionContext`. Only Claude Code tells it: of Codex nothing is ever stored. */
  contextOf(req: { agentId: string; sessionId: string }): SizeReading | null {
    return this.deps.db.read((sqlite) => {
      const chat = chatOfSession(sqlite, req)
      return chat && chatSize(sqlite, chat)
    })
  }

  /** The engine's `compactSession`. */
  async compactSession(req: {
    agentId: string
    sessionId: string
    keep?: string
  }): Promise<CompactSessionResult> {
    const chat = this.deps.db.read((sqlite) => chatOfSession(sqlite, req))
    if (!chat) return failed(undefined, 'no_session')
    return this.compact({ ...chat, ...(req.keep === undefined ? {} : { keep: req.keep }) })
  }

  private async compact({
    jobId,
    agentId,
    keep,
  }: ChatOfAgent & { keep?: string }): Promise<CompactSessionResult> {
    const { db, ingest } = this.deps
    this.assertOpen()
    const agent = getCodingAgent(db.sqlite, agentId)
    if (!agent || !capabilitiesOf(db.sqlite, agentId)?.compact) return failed()
    const held = this.holdOf(agent)
    if (held !== null) return failed(held)
    if (this.queues.has(agentId) || heldCopies.has(copyKey(jobId, agentId)))
      return failed(undefined, 'session_busy')
    const session = cliSessionFor(db.sqlite, jobId, agentId)
    const last = db.sqlite
      .prepare(
        `SELECT work_copy AS folder, model FROM message_runs
         WHERE job_id = ? AND agent_id = ? AND work_copy IS NOT NULL ORDER BY rowid DESC LIMIT 1`,
      )
      .get(jobId, agentId) as { folder: string; model: string | null } | undefined
    if (session === null || !last) return failed(undefined, 'no_session')
    const runId = `cr_${randomUUID()}`
    const model = last.model ?? agent.model
    const words = keepWords(keep ?? '')
    await ingest.submit({
      ...{ source: `coding:${agentId}`, identity: `compaction:${runId}` },
      apply({ sqlite, now }) {
        sqlite
          .prepare(
            `INSERT INTO runs (id, profile, origin, score_turn_id, session_id, status, model, started_at, updated_at, runtime)
             VALUES (?, ?, 'score', NULL, ?, 'queued', ?, ?, ?, ?)`,
          )
          .run(runId, agentId, session, model, now, now, agent.runtime)
        beginCompaction(sqlite, runId, { jobId, agentId })
        return [runDraft(sqlite, runId)]
      },
    })
    // Stopped, or Score closed, before it stood in the agent's line: nothing is started.
    if (this.isCancelled(runId) || this.endIsKept(runId)) return stoppedAnswer('user', 0)
    if (this.closed) {
      await this.finish(newTranslation(runId, agentId, jobId), stoppedInfo('shutdown', 0, 'estimated')) // prettier-ignore
      return stoppedAnswer('shutdown', 0)
    }
    let answer: CompactSessionResult = failed()
    const entry = this.takeUp(
      agent,
      // It answers no message, so nothing is found under this name.
      { runId, turnId: `compaction:${runId}` },
      { job: jobId, input: '', model },
      async (its) => {
        answer = await this.sumUp(its, {
          ...{ jobId, agentId, session, model, words },
          folder: last.folder,
        })
      },
    )
    await entry.ended
    // Stopped while it waited, or before anything was started.
    return this.isCancelled(runId) ? stoppedAnswer('user', 0) : answer
  }

  private isCancelled(runId: string): boolean {
    return readRun(this.deps.db.sqlite, runId).status === 'cancelled'
  }

  /** Why nothing of this agent may be started now, as for a turn. */
  private holdOf(agent: StoredCodingAgent): string | null {
    try {
      assertAgentAdmits(this.deps.db.sqlite, agent.id)
    } catch (error) {
      if (error instanceof HttpError) return error.message
      throw error
    }
    const paused = pausedNote(this.deps.db.sqlite, agent)
    if (paused !== null) return paused
    if (this.hasUnresolvedGroup(agent.id)) return UNRESOLVED_NOTE
    return this.deps.frozen?.() ?? this.deps.unit?.block() ?? null
  }

  private async sumUp(entry: ActiveRun, chat: Sums): Promise<CompactSessionResult> {
    const { db, ingest } = this.deps
    const { runId, agentId } = entry
    const translation = newTranslation(runId, agentId, chat.jobId)
    const end = async (info: Omit<TerminalInfo, 'costKind'>, answer: CompactSessionResult) => {
      await this.finish(translation, { ...info, costKind: 'estimated' })
      return answer
    }
    const turnMs = this.deps.maxTurnMs ?? 30 * 60_000
    const refuse = (why: string) => end({ status: 'failed', error: why }, failed(why))
    const stop = async () => {
      const reason = entry.stopBeforeStart ?? 'user'
      await this.finish(translation, stoppedInfo(reason, turnMs, 'estimated'))
      return stoppedAnswer(reason, turnMs)
    }
    if (entry.stopBeforeStart) return stop()
    // Read as it is now: it may have waited.
    const agent = getCodingAgent(db.sqlite, agentId)
    if (!agent) return refuse('This coding agent was removed')
    const driver = driverFor(agent.runtime)
    const cli = await this.cliRefusal(agent, driver, true)
    if (cli) return refuse(cli.notice)
    const checked = await checkRoot(chat.folder, this.deps.policy)
    if (!checked.ok) return refuse(folderNote(chat.folder, checked.reason))
    const command = this.deps.locator.nativeCommand(driver)
    if (!command.ok) return refuse(command.message)
    const held = this.holdOf(agent)
    if (held !== null) return refuse(held)
    if (entry.stopBeforeStart) return stop()
    await ingest.submit(runningObservation(translation))

    const settings = driver.settingsFile?.(this.denyPaths(), this.denyFiles())
    const args = driver.buildArgs({
      ...{
        workspace: checked.real,
        permission: 'read-only',
        model: chat.model,
        sessionId: chat.session,
      },
      settingsPath: writeSettings(this.deps.home, agentId, settings),
      ...{
        denyPaths: this.denyPaths(),
        denyFiles: this.denyFiles(),
        denyWrites: this.denyWrites(),
      },
    })
    const deadline = Date.now() + turnMs
    let index = 0
    const start = async (
      attempt: number,
      stdin: string,
      keeps: (event: CodingEvent) => boolean,
    ) => {
      const heard: Heard = { shortened: false, refused: null, result: null }
      const unit = this.deps.unit?.usable() ? this.deps.unit : undefined
      const parser = driver.createParser({ cwd: checked.real })
      const outcome = await this.launchAttempt(unit, {
        ...{ entry, agent, attempt, parser, deadline },
        command: {
          ...{ file: command.file, args: [...command.args, ...args], cwd: checked.real, stdin },
          env: launchEnv(this.deps.locator.childEnv(), driver, {
            ...{ long: undefined, keepsSteps: false, atOnce: {}, box: null },
          }),
        },
        ...{ retainedBytes: () => translationBytes(translation), preparedPolicyId: undefined },
        ...{ owner: undefined, stopCause: () => 'stop' },
        onEvent: async (event) => {
          if (event.kind === 'shortened') heard.shortened = true
          if (event.kind === 'not_shortened') heard.refused = event
          if (event.kind === 'result') heard.result ??= event
          if (keeps(event)) await ingest.submit(eventObservation(translation, event, index++))
        },
      })
      if (!outcome.groupGone) entry.unproven = true
      return { outcome, heard }
    }

    const { outcome, heard } = await start(
      ...[0, `/compact ${chat.words}`.trim()],
      // Where nothing was summed up it tells no totals of the session, only zeros: they'd count all of it again later.
      (event) =>
        ['session', 'window', 'shortened', 'summary'].includes(event.kind) ||
        (event.kind === 'usage' && event.ofSession === true),
    )
    const group = { group: outcome.groupGone ? ('released' as const) : ('unconfirmed' as const) }
    if (heard.shortened) {
      if (outcome.groupGone && !outcome.stopped && !entry.stopBeforeStart) {
        // Free, and it asks no model. Without it the size is known with the agent's next message.
        if (outcome.launchId) await this.deps.unit?.settleLaunch(outcome.launchId, 'retried')
        else this.forgetProcess(runId)
        const after = await start(1, '/context', () => false).catch((error: unknown) => {
          this.deps.onError?.(error)
          return null
        })
        const used = sizeSaid(after?.heard.result?.text ?? '')
        if (used !== null)
          await ingest.submit(
            eventObservation(translation, { kind: 'size', used, model: null }, index++),
          )
      }
      const came = shorteningOfRun(db.sqlite, runId)
      return end(
        { status: 'completed', group: entry.unproven ? 'unconfirmed' : 'released' },
        {
          ...{ status: 'compacted', before: null, after: null },
          ...(came ? { shortening: came } : {}),
        },
      )
    }
    if (outcome.stopped) {
      await this.finish(translation, {
        ...stoppedInfo(outcome.stopped, turnMs, 'estimated'),
        ...group,
      })
      return stoppedAnswer(outcome.stopped, turnMs)
    }
    const said = oneLine(
      heard.refused?.said ?? heard.result?.error ?? heard.result?.text ?? outcome.stderr,
      SAID_CHARS,
    )
    if (heard.refused && TOO_SHORT.test(said))
      return end({ status: 'completed', ...group }, { status: 'nothing' })
    if (refusesResume(driver, said))
      return end({ status: 'failed', error: said, ...group }, failed(undefined, 'no_session'))
    return end(
      {
        status: 'failed',
        error: said || (outcome.refusal ?? 'Claude Code didn’t sum up its chat'),
        ...group,
      },
      {
        ...failed(outcome.refusal ?? undefined),
        ...(said === '' ? {} : { said: redactBounded(said, 1024) }),
      },
    )
  }
}
