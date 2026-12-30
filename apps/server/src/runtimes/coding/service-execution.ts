import { goalCommand } from '@score/contract'
import { runWorksIn } from '../../domain/copy-holds.ts'
import { onlyLooks } from '../../domain/goals/work/gate.ts'
import { programWorksIn } from '../../domain/connector-sign-in/outside-files.ts'
import { inputWithoutSession } from '../../domain/routing-admission.ts'
import { effectiveLimits, subagentDriverOptions } from '../../domain/subagents.ts'
import { programEfforts } from '../../engines/program.ts'
import { endedByItself, infoOf, stoppedInfo } from './outcome-info.ts'
import { boxSettings } from './service-box.ts'
import { driverFor } from './drivers.ts'
import { frameOf, OWN_STEPS } from './instructions.ts'
import { CappedText } from './note.ts'
import { checkRoot } from '../../workspace/policy.ts'
import { redact } from '../../redact.ts'
import { atOnceEnv, chatSettings, launchEnv } from './launch-env.ts'
import { deliver, writeSettings } from './run-files.ts'
import { CodingRuntimeLong, NEEDS_UNIT } from './service-long.ts'
import { isPast, type Deadline } from './supervisor.mjs'
import {
  folderNote,
  refusesResume,
  oneLine,
  LEFT_FOLDER,
  UNRESOLVED_NOTE,
  type ActiveRun,
} from './service-types.ts'
import {
  cliSessionFor,
  cliSessionTold,
  forgetCliSession,
  getCodingAgent,
  NOTHING_TOLD,
  rememberCliInstructions,
  type StoredCodingAgent,
} from './store.ts'
import {
  eventObservation,
  heardObservation,
  newTranslation,
  runningObservation,
  translationBytes,
  type TerminalInfo,
} from './translate.ts'
import { heard } from './heard.ts'
import { listened } from './step-lists/keeper.ts'
import type { CodingEvent } from './types.ts'
import type { StopReason } from './process.ts'

export class CodingRuntimeExecution extends CodingRuntimeLong {
  protected async executeRun(
    temporary: string[],
    entry: ActiveRun,
    admitted: StoredCodingAgent,
    input: string,
    job: string | null,
    /** The model admitted with the turn (`req.model ?? agent.model` at admission): what the row says is what runs. */
    model: string | null,
  ): Promise<void> {
    const { db, ingest, locator } = this.deps
    // A queued turn starts long after admission: permission, workspace and the rest are read as they are now.
    const agent = getCodingAgent(db.sqlite, admitted.id)
    if (!agent)
      return void (await this.finish(newTranslation(entry.runId, admitted.id, job), {
        status: 'failed',
        error: 'This coding agent was removed',
        costKind: 'unknown',
      }))
    const driver = driverFor(agent.runtime)
    const translation = newTranslation(entry.runId, agent.id, job, Boolean(entry.owner))
    translation.subagentJobId = job ?? entry.jobId ?? null
    const costKind = agent.runtime === 'claude-code' ? 'estimated' : 'unknown'
    // One wall-clock budget for the whole turn, whichever launch it takes.
    const turnMs = this.deps.maxTurnMs ?? 30 * 60_000
    const owner = entry.owner
    // An owned worker runs what its policy says (7.7b §3), never what the agent row says now: permission, model and
    // workspace come from the policy the person approved; a row changed to `full` and back changes nothing here.
    const frozenPolicy = owner?.policy
    if (frozenPolicy) {
      agent.permission = frozenPolicy.policy.permission
      agent.workspace = frozenPolicy.policy.workspace.real
      model = frozenPolicy.policy.model
    } else {
      // The folder of the message or the room (3.20.0), read now: both may have changed since admission. From here on
      // `agent.workspace` is the one folder: the root check below, `checked.real` for the spawn, the parser and the args.
      const folder = this.workspaceFor(agent, entry.turnId)
      if (folder === null)
        return void (await this.finish(translation, {
          ...{ status: 'failed', error: LEFT_FOLDER, costKind },
        }))
      agent.workspace = folder
      if (onlyLooks(db.sqlite, entry.turnId)) agent.permission = 'read-only'
    }
    // Ends the run without a launch having been requested. An owned run leaves the reason class for its executor.
    const endUnlaunched = async (cause: string, info: TerminalInfo): Promise<void> => {
      if (owner) this.recordRefusal(entry.runId, cause, info.error ?? null)
      await this.finish(translation, owner ? { ...info, ownedResult: true } : info)
    }
    const stopCause = (reason: StopReason): string =>
      reason === 'shutdown' ? 'restart' : reason === 'timeout' ? 'deadline' : 'stop'
    const stopped = (reason: StopReason) => stoppedInfo(reason, turnMs, costKind)
    if (entry.stopBeforeStart)
      return void (await endUnlaunched(
        stopCause(entry.stopBeforeStart),
        stopped(entry.stopBeforeStart),
      ))
    // The program has a /goal of its own, which would run by its rules (decision 240). Nothing but a person makes a goal.
    if (goalCommand(input) !== null)
      return void (await endUnlaunched('goal', {
        ...{
          status: 'failed',
          error: 'Only you can start a goal: send /goal in the chat.',
          costKind,
        },
      }))
    // An owned turn needs a supervised unit; a host that lost them since admission refuses it here.
    if (owner && !this.deps.unit?.usable())
      return void (await endUnlaunched('needs_units', {
        status: 'failed',
        error: 'Score can’t supervise coding runs right now.',
        costKind,
      }))
    // A queued turn may start long after admission: the CLI may have been replaced meanwhile.
    const refusal = await this.cliRefusal(agent, driver, true)
    if (refusal)
      return void (await endUnlaunched(refusal.cause, {
        status: 'failed',
        error: refusal.notice,
        costKind,
      }))
    // With the version that was just read. It may wait for the person, so everything below is looked at after it.
    const way = await this.wayOf(entry, agent, driver)
    // Nothing ran, so the message isn't lost: `recover()` takes the turn up again.
    if (way === 'later') return
    if (typeof way === 'object')
      return void (await endUnlaunched('needs_units', {
        ...{ status: 'failed', error: way.refused, costKind },
      }))
    // An earlier turn's tools may still be running (its group was never proven gone): no new turn until they have ended.
    if (this.hasUnresolvedGroup(agent.id))
      return void (await endUnlaunched('hold', {
        status: 'failed',
        error: UNRESOLVED_NOTE,
        costKind,
      }))
    // The folder may have changed since admission.
    const checked = await checkRoot(agent.workspace, this.deps.policy)
    if (!checked.ok)
      return void (await endUnlaunched('workspace_unavailable', {
        status: 'failed',
        error: folderNote(agent.workspace, checked.reason),
        costKind,
      }))
    // The final check before launching: a Stop or shutdown that arrived during the awaits above ends the turn unlaunched.
    if (entry.stopBeforeStart)
      return void (await endUnlaunched(
        stopCause(entry.stopBeforeStart),
        stopped(entry.stopBeforeStart),
      ))
    const { real } = checked
    this.deps.db.tx((sqlite) => {
      runWorksIn(sqlite, entry.turnId, real)
      if (job) programWorksIn(sqlite, { jobId: job, folder: real, agentId: agent.id })
    })
    const limits = effectiveLimits(db.sqlite, agent.id, translation.subagentJobId)
    const atOnce = atOnceEnv(driver, limits.maxConcurrent)
    const box = await this.boxOf(entry, agent, driver, real)
    const long =
      way === 'long' ? this.longOf(entry, agent, driver, real, temporary, { box, atOnce }) : null
    if (long) entry.long = long
    const base = driver.settingsFile?.(this.denyPaths(), this.denyFiles())
    const own = owner ? base : chatSettings(base, atOnce)
    const settingsPath =
      long?.settingsPath ??
      (box && own ? boxSettings(box, own.content) : writeSettings(this.deps.home, agent.id, own))
    // The policy-built invocation of an owned worker is prepared right after Score wrote its settings file: every identity
    // is read again and the id computed from what will really run; a difference ends the run before anything is armed.
    let preparedPolicyId: string | undefined
    const steps = this.stepsOf(entry.runId, agent)
    const keepsSteps = !owner && agent.permission !== 'read-only'
    let resume = job && !owner ? cliSessionFor(db.sqlite, job, agent.id) : null
    const fresh = () => (input = inputWithoutSession(db.sqlite, entry.turnId, input))
    if (job && !owner && !resume) fresh()
    // Event numbers keep counting across attempts: they name the observations, and a fallback's must not collide.
    let index = 0
    // The records that show nothing in the chat, counted for the same reason.
    let unshown = 0
    // An owned run's expiry never exceeds the orchestration's absolute deadline (7.7b §9); the executor's authorise
    // refuses the release if that deadline has moved earlier or passed by then.
    // A turn that may ask has a clock of its own, which stands still while a question waits (RT.CC-11).
    const asks = long ? null : await this.asksOf(entry, agent, driver, real, turnMs, box)
    if (asks) entry.endAsks = asks.end
    const deadline: Deadline = long
      ? 'none'
      : (asks?.hardDeadline ?? Math.min(Date.now() + turnMs, owner?.deadlineAt ?? Infinity))
    for (let attempt = 0; attempt < 2; attempt++) {
      let result: Extract<CodingEvent, { kind: 'result' }> | undefined
      // One terminal per attempt (re-review 6 #1): the first result stands, a second one is loss, never a replacement.
      let extraResult = false
      const text = new CappedText()
      // Anything the CLI did besides naming its session and reporting a result.
      let worked = false
      // Between fallback attempts too: nothing launches once Stop or shutdown has been asked for.
      if (entry.stopBeforeStart)
        return void (await endUnlaunched(
          stopCause(entry.stopBeforeStart),
          stopped(entry.stopBeforeStart),
        ))
      const made = (long ?? driver).createParser({ cwd: checked.real })
      const parser = heard(listened(made, steps), () => {
        ingest
          .submit(heardObservation(translation, unshown++))
          .catch((error: unknown) => this.deps.onError?.(error))
      })
      const command = locator.nativeCommand(driver)
      if (!command.ok)
        return void (await endUnlaunched(command.cause, {
          status: 'failed',
          error: command.message,
          costKind,
        }))
      if (frozenPolicy) {
        const checked = this.checkWorkerPolicy(agent.id, frozenPolicy.policy, command)
        if (!checked.ok)
          return void (await endUnlaunched(checked.cause, {
            status: 'failed',
            error: checked.detail,
            costKind,
          }))
        preparedPolicyId = checked.id
        if (checked.id !== frozenPolicy.id)
          return void (await endUnlaunched('agent_changed', {
            status: 'failed',
            error: `${driver.label} or its settings changed since this run was approved.`,
            costKind,
          }))
      }
      const askConfig = (await asks?.configFor(attempt, temporary)) ?? null
      const screen = await this.screenOf(entry, attempt, temporary)
      // Not a visible queued -> running step for a turn that has been stopped already.
      if (entry.stopBeforeStart)
        return void (await endUnlaunched(
          stopCause(entry.stopBeforeStart),
          stopped(entry.stopBeforeStart),
        ))
      await ingest
        .submit(runningObservation(translation))
        .catch((error: unknown) => this.deps.onError?.(error))
      if (entry.stopBeforeStart)
        return void (await endUnlaunched(
          stopCause(entry.stopBeforeStart),
          stopped(entry.stopBeforeStart),
        ))
      // The last admission boundary for the process-group engine: a restore, journal or coding fence raised since
      // admission keeps the CLI from starting (re-review 2 #2; decision 69 removed the fallback journal that held this).
      if (!this.deps.unit?.usable()) {
        const barrier = this.deps.frozen?.() ?? this.deps.unit?.block() ?? null
        if (barrier)
          return void (await endUnlaunched(this.deps.frozen?.() ? 'frozen' : 'fenced', {
            status: 'failed',
            error: barrier,
            costKind,
          }))
      }
      // Nothing below waits before the launch, so what is true here is true there (RT.CC-1).
      const late = this.lateRefusal(agent.id, entry)
      if (late)
        return void (await endUnlaunched(late.cause, {
          status: 'failed',
          error: late.message,
          costKind,
        }))
      const frame = frameOf(agent)
      const pictures = this.picturesOf(entry)
      const delivery = deliver({
        ...{ home: this.deps.home, agentId: agent.id, launch: `${entry.runId}-${attempt}` },
        ...{ byFile: driver.instructions === 'file', frame },
        note: [long?.note, box?.note].filter(Boolean).join('\n\n'),
        steps: keepsSteps && driver.stepsAs ? OWN_STEPS[driver.stepsAs] : '',
        memory: this.deps.memory?.(agent.id) ?? '',
        ...(resume && job ? cliSessionTold(db.sqlite, job, agent.id) : NOTHING_TOLD),
        ...{ resumed: resume !== null, message: input + pictures.note, temporary },
      })
      // 3.14.1 (owner): the agent's own advisor (Claude Code's --advisor), on every turn, in chats and job steps alike.
      const advisorModel = driver.runtime === 'claude-code' ? agent.advisorModel : null
      const effort = entry.effort ?? agent.effort
      const args = driver.buildArgs({
        workspace: checked.real,
        permission: agent.permission,
        model,
        // A level that was set for another model may be one this model doesn't take.
        effort: programEfforts(agent.runtime, model).find((level) => level === effort) ?? null,
        sessionId: resume,
        settingsPath: frozenPolicy?.policy.settings?.path ?? settingsPath,
        denyPaths: this.denyPaths(),
        denyFiles: this.denyFiles(),
        denyWrites: this.denyWrites(),
        ...subagentDriverOptions(db.sqlite, agent.id, translation.subagentJobId),
        ...(frozenPolicy ? { worker: true } : {}),
        ...(delivery.file ? { instructionsFile: delivery.file } : {}),
        ...(delivery.refresh ? { refreshSystemPrompt: true } : {}),
        ...(advisorModel ? { advisorModel } : {}),
        ...(askConfig ? { askConfig } : {}),
        ...(screen ? { screen } : {}),
        ...(long ? { long: { asks: long.asks } } : {}),
        pictures: pictures.files,
      })
      // Saving an event can fail. The supervised backend stops the run and the result is not used (design §4); the
      // fallback keeps the run going but cannot call it complete either.
      let threadId: string | null = null
      const handleEvent = async (event: CodingEvent): Promise<void> => {
        if (event.kind === 'session') threadId = event.sessionId
        if (event.kind === 'result') {
          if (result) extraResult = true
          else result = event
        }
        if (event.kind === 'text') text.push(event.text)
        if (event.kind !== 'session' && event.kind !== 'result') worked = true
        await ingest.submit(eventObservation(translation, event, index++))
      }
      const unit = this.deps.unit?.usable() ? this.deps.unit : undefined
      // Owned runs and long work never take the process-group engine (checked above and at admission).
      if ((owner || long) && !unit)
        return void (await endUnlaunched('needs_units', {
          status: 'failed',
          error: long ? NEEDS_UNIT : 'Score can’t supervise coding runs right now.',
          costKind,
        }))
      const outcome = await this.launchAttempt(unit, {
        entry,
        agent,
        attempt,
        command: {
          file: command.file,
          args: [...command.args, ...args],
          env: launchEnv(locator.childEnv(), driver, { long: long?.env, keepsSteps, atOnce, box }),
          cwd: checked.real,
          stdin: long ? long.first(delivery.prompt) : delivery.prompt,
        },
        long: long?.attach,
        parser,
        retainedBytes: () => translationBytes(translation) + text.size,
        deadline,
        preparedPolicyId,
        owner,
        stopCause,
        onEvent: handleEvent,
      })

      // Several results, one answer: known only now.
      for (const event of parser.finish?.() ?? [])
        await handleEvent(event).catch((error: unknown) => {
          outcome.complete = false
          outcome.reasons.push('ingest-failure')
          this.deps.onError?.(error)
        })
      if (!outcome.groupGone) entry.unproven = true
      const stderr = oneLine(outcome.stderr, 400)
      // Loss anywhere in the stream (also after the result record) takes the authority away, decided once the whole
      // stream was processed (re-review #3). It is evaluated before anything else is decided from this attempt: a
      // record Score dropped may have been work (a tool call it could not read), so "nothing happened" is unprovable.
      const lost =
        parser.lossReason?.() ??
        (extraResult ? 'The CLI reported more than one result for this attempt' : null)
      if (!outcome.spawnError && outcome.refusal === null)
        this.recordQuota(agent, driver.runtime, parser.quota?.() ?? null, threadId, locator)
      // A resumed session the CLI refused before doing anything: start fresh once, and forget the dead id. Only with
      // proof that nothing ran: the first group is gone, no output or tool call was seen, and the CLI itself said the
      // session is unknown (a generic "not found" proves nothing). The second launch shares the turn's deadline.
      if (
        attempt === 0 &&
        !owner &&
        resume &&
        !worked &&
        lost === null &&
        !isPast(deadline, Date.now()) &&
        endedByItself(outcome) &&
        (outcome.exitCode !== 0 || result?.ok === false) &&
        refusesResume(driver, result?.error ?? stderr)
      ) {
        // Proven gone and nothing is being finished: the record goes now so the second launch can write its own.
        if (outcome.launchId) await unit?.settleLaunch(outcome.launchId, 'retried')
        else this.forgetProcess(entry.runId)
        if (job) forgetCliSession(db.sqlite, job, agent.id)
        resume = null
        fresh()
        continue
      }
      const verdict =
        lost !== null && result?.verdict
          ? { eligible: false, reply: null, reason: lost }
          : result?.verdict
      const info: TerminalInfo = outcome.stopped
        ? stopped(outcome.stopped)
        : infoOf({
            ...{ outcome, result, verdict, stderr, costKind },
            ...{ text: text.value, label: driver.label },
          })
      // Plans and hand-offs read only an eligible authoritative reply (design v3 §5).
      if (outcome.refusal === null && info.reply === undefined) info.reply = null
      if (outcome.launchId)
        unit?.noteEligibility(
          outcome.launchId,
          info.status === 'completed'
            ? 'eligible'
            : (verdict?.reason ?? outcome.reasons.join(', ')) || info.status,
        )
      if (outcome.leftovers && info.status === 'completed')
        info.output =
          `${info.output ?? ''}\n\nSome programs the agent started were still running when it finished, so Score stopped them.`.trim()
      const notice = await this.noticeOf(entry, driver, parser.notes?.(), info.status)
      if (notice !== '') info.notice = notice
      // What stood open went with the program.
      long?.end()
      steps.end()
      await entry.endScreen?.()
      // The record goes in the same transaction as the result, and only with proof the group ended. Without it the run
      // still ends (the reply is shown) but is marked unconfirmed, the record stays, and Score keeps stopping it.
      info.group = outcome.groupGone ? 'released' : 'unconfirmed'
      if (!outcome.groupGone)
        info.error =
          `${info.error ?? ''} Some programs the agent started couldn’t be stopped. ${UNRESOLVED_NOTE}`.trim()
      if (info.error) info.error = redact(info.error)
      if (owner) {
        info.ownedResult = true
        // A launch that ended before the CLI (revoked, refused) leaves its typed cause for the executor.
        if (outcome.refusal !== null && outcome.refusalCause !== null)
          this.recordRefusal(entry.runId, outcome.refusalCause, outcome.refusal)
      }
      // The CLI took this turn's prompt: its session now holds this block (a failed launch changes nothing).
      if (
        job &&
        !owner &&
        !outcome.spawnError &&
        outcome.refusal === null &&
        (threadId !== null || resume !== null)
      )
        try {
          rememberCliInstructions(db.sqlite, job, agent.id, delivery.told)
        } catch (error) {
          this.deps.onError?.(error)
        }
      await this.finish(translation, info)
      if (!outcome.groupGone) {
        if (outcome.launchId) void unit?.reap(outcome.launchId, this.deps.reapRetryMs)
        else void this.reapInBackground(entry.runId)
      }
      return
    }
  }
}
