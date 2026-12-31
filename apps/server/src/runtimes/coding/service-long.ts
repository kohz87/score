import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { ChatRunning, LongWork, LongWorkOutput } from '@score/contract'
import {
  liveMessages,
  messageRead,
  stillWaits,
  type LiveMessage,
} from '../../domain/live-messages.ts'
import { copiedFrom } from '../../domain/workspaces.ts'
import type { Observation } from '../../hub/ingest.ts'
import { realOf } from './asks/files.ts'
import { NoClock } from './asks/turn-clock.ts'
import type { ProgramInput } from './coding-socket.ts'
import { claudeLong } from './long-work/claude-long.ts'
import { each } from './long-work/each.ts'
import { Forgotten } from './long-work/forgotten.ts'
import { ClaudeHost, type TaskStop } from './long-work/host.ts'
import { OwnAgents } from './long-work/own-agents.ts'
import { PersonQuestions } from './long-work/person-questions.ts'
import { FolderRulesKeeper, holds } from './long-work/rules.ts'
import { ORDINARY, rulesGate } from './long-work/rules-gate.ts'
import { MARK, newMark } from './long-work/rules-try.ts'
import { LongSettings } from './long-work/settings.ts'
import { chatRunning, noteSeen } from './long-work/running.ts'
import { BackgroundPlaces, MOST_AT_ONCE } from './long-work/slots.ts'
import { readOutput, readWork, WorkKeeper, type WorkSink } from './long-work/work-store.ts'
import { driverFor } from './drivers.ts'
import { StepKeeper } from './step-lists/keeper.ts'
import { settingsWith } from './launch-env.ts'
import { writeSettings } from './run-files.ts'
import { CodingRuntimeAsks, type Driver } from './service-asks.ts'
import type { TurnBox } from './agent-box/agent-box.ts'
import type { StopReason } from './process.ts'
import { boxSettings } from './service-box.ts'
import type { ActiveRun } from './service-types.ts'
import type { StoredCodingAgent } from './store.ts'
import type { LineParser, ParserOptions } from './types.ts'

/** Before what the person writes meanwhile, so that no text of theirs is taken for a command of the program (`/goal`). */
const WHILE_YOU_WORK = 'The person writes, while you work:\n\n'
const TAKEN_BACK =
  'The person has taken back a message they sent you while you worked. Leave it out of what you do:\n\n'
/** After these it may be that a message waits, or that one doesn't any more. */
const LOOK_AFTER = /^(?:message\.|brief\.|agent\.updated$|job\.upserted$|system\.status$)/

export const NEEDS_UNIT =
  'Long work needs a computer on which Score can start programs as units of systemd, so that a Stop leaves nothing running. This one can’t do that now, so nothing was started. The page of this agent says what is missing. Switch long work off for the agent to go on with ordinary turns.'
const AGAIN = 'Check the version again'
const NOBODY = { refused: 'Score couldn’t ask you how to go on, so nothing was started.' }

/** What a turn becomes. `later`: Score ends while it waits, and goes on asking when it is back. `refused`: it isn't started, and why. */
export type Way = 'long' | 'ordinary' | 'later' | { refused: string }

/** One long turn (LW-2), whichever launch it takes. */
export interface LongTurn {
  settingsPath: string | null
  env: Readonly<Record<string, string>>
  note: string
  /** Whether its questions go to the person. */
  asks: boolean
  createParser(options: ParserOptions): LineParser
  /** What goes in as the program starts. Each launch begins here. */
  first(prompt: string): string
  attach(input: ProgramInput): void
  stop(): void
  /** Any number of times; the first one counts. `isWell`: the turn ended well. */
  end(isWell?: boolean): void
}

/** Long work of an agent: only behind its own switch, which a person turns with the password (decision 245). */
export abstract class CodingRuntimeLong extends CodingRuntimeAsks {
  private readonly keepers = new Map<string, WorkKeeper>()
  private readonly taskStops = new Map<string, (id: string) => Promise<TaskStop>>()
  /** What Score itself asks about long work. */
  private readonly questions = new PersonQuestions(this.deps)
  /** The checks of the folders they work in. */
  private readonly rules = new FolderRulesKeeper({
    // As in a long turn: only Claude Code has one, and its checks.
    ...{ db: this.deps.db, env: () => ({ ...this.deps.locator.childEnv(), ...claudeLong.env }) },
    checkMs: this.deps.folderCheckMs,
  })
  /** Turns whose folder is being looked at now. */
  private readonly looking = new Map<string, AbortController>()
  /** The Long work card of an agent's page. */
  readonly longSettings = new LongSettings({
    ...{ db: this.deps.db, locator: this.deps.locator, rules: this.rules },
    ...{ units: () => this.deps.unit?.usable() ?? false },
  })

  /** The engine's `answerQuestion`. */
  answerQuestion(req: { runId: string; promptId: string; answer: string }) {
    return this.questions.answered(req)
  }

  protected override requestStop(entry: ActiveRun, reason: StopReason): void {
    this.questions.stop(entry.runId, reason === 'shutdown' && !entry.process)
    super.requestStop(entry, reason)
    this.looking.get(entry.runId)?.abort()
  }

  /** What a long turn does; null: it isn't one. */
  workOf(runId: string): LongWork | null {
    return this.deps.db.read((sqlite) => readWork(sqlite, runId))
  }
  outputOf(runId: string, commandId: string): LongWorkOutput | null {
    return (
      this.keepers.get(runId)?.outputNow(commandId) ??
      this.deps.db.read((sqlite) => readOutput(sqlite, runId, commandId))
    )
  }

  /** Keeps the to-do list of a turn, long or not (decision 260). */
  protected stepsOf(runId: string, agent: StoredCodingAgent): StepKeeper {
    const { db, ingest, onError } = this.deps
    return new StepKeeper(driverFor(agent.runtime).stepsAs, runId, {
      read: (fn) => db.read(fn),
      submit: (apply) =>
        ingest.submit({
          ...{ source: 'work-status', identity: `steps:${runId}:${randomUUID()}` },
          apply: ({ sqlite, now }) => apply(sqlite, now),
        }),
      onError,
    })
  }

  /** What runs beside the turns of a chat. Give it a database that is being read. */
  runningIn(sqlite: DatabaseSync, jobId: string, all = false): ChatRunning {
    const canStop = (runId: string, id: string) =>
      this.keepers.get(runId)?.state.canStop(id) ?? false
    return chatRunning(sqlite, jobId, new Date().toISOString(), canStop, all)
  }
  /** Ends one command or own agent of a turn, by the program's own means; the turn goes on. */
  stopTask(runId: string, id: string): Promise<TaskStop> {
    return this.taskStops.get(runId)?.(id) ?? Promise.resolve('gone')
  }
  async outputSeen(runId: string, id: string): Promise<void> {
    await this.deps.ingest.submit({
      ...{ source: 'running', identity: `seen:${runId}:${id}:${randomUUID()}` },
      apply: ({ sqlite, now }) => noteSeen(sqlite, runId, id, now),
    })
  }

  /**
   * Only what a person asks for in a chat may work long: somebody has to be there to stop it. A version Score doesn't know for it
   * waits for the person, for as long as they take: as an ordinary turn it would be ended by the clock, and they'd not know why.
   */
  protected async wayOf(entry: ActiveRun, agent: StoredCodingAgent, driver: Driver): Promise<Way> {
    const { long } = driver
    if (!agent.longWork || !long || entry.owner || !this.deps.ingest.onCommitted) return 'ordinary'
    if (this.watchedJob(entry) === null) return 'ordinary'
    // Without one, a command that was started in a group of its own outlives a Stop, and nothing says so.
    if (!this.deps.unit?.usable()) return { refused: NEEDS_UNIT }
    let version = (await this.deps.locator.detect(driver)).version
    let asked = false
    try {
      while (!entry.stopBeforeStart && (version === null || !long.versions.includes(version))) {
        if (!asked) this.waitsForPerson(entry, agent, true)
        const still = asked ? 'That is still so. ' : ''
        asked = true
        const { answer } = this.questions.ask({
          ...{ agentId: agent.id, runId: entry.runId, options: [AGAIN, ORDINARY] },
          question: `${still}Long work waits: Score hasn’t been tried for it with ${driver.label} ${version ?? 'of an unknown version'}, only with ${long.versions.join(', ')}. The program may have updated itself. Update Score or install a version it knows, then check again. An ordinary turn has a time limit.`,
        })
        const said = await answer
        if (said === ORDINARY) return 'ordinary'
        // Without a card nobody can say anything, and nobody would know that it waits.
        if (said === null && !entry.stopBeforeStart) return NOBODY
        if (!entry.stopBeforeStart)
          version = (await this.deps.locator.detect(driver, { fresh: true })).version
      }
      const folder = realOf(agent.workspace)
      const look = new AbortController()
      this.looking.set(entry.runId, look)
      const way = await rulesGate({
        signal: look.signal,
        ...{ rules: this.rules, folder, copyOf: copiedFrom(this.deps.db.sqlite, folder) },
        stopped: () => Boolean(entry.stopBeforeStart),
        ask: (question, options) => {
          if (!asked) this.waitsForPerson(entry, agent, true)
          asked = true
          return this.questions.ask({ agentId: agent.id, runId: entry.runId, question, options })
            .answer
        },
      })
      // Stopped meanwhile: the caller looks at that itself.
      if (asked && entry.stopBeforeStart === 'shutdown') return 'later'
      return way === 'nobody' ? NOBODY : way
    } finally {
      this.looking.delete(entry.runId)
      if (asked) this.waitsForPerson(entry, agent, false)
    }
  }

  /** Null: nobody watches this turn any more. */
  protected longOf(
    entry: ActiveRun,
    agent: StoredCodingAgent,
    driver: Driver,
    folder: string,
    temporary: string[],
    { box, atOnce }: { box: TurnBox | null; atOnce: Readonly<Record<string, string>> },
  ): LongTurn | null {
    const { long } = driver
    const { db, home, ingest, onError } = this.deps
    const jobId = this.watchedJob(entry)
    if (!long || !ingest.onCommitted || jobId === null) return null
    const { runId, turnId } = entry
    // First what may fail, as nothing has to be cleared away yet.
    const places = new BackgroundPlaces(
      join(home, 'coding', agent.id, `places-${runId}`),
      agent.longBackground ? MOST_AT_ONCE : 0,
    )
    const content = settingsWith(
      long.settings(this.denyPaths(), this.denyFiles(), places.hook(), box !== null),
      atOnce,
    )
    const settingsPath = box
      ? boxSettings(box, content)
      : writeSettings(home, agent.id, { name: `claude-settings-${runId}.json`, content })
    if (settingsPath) temporary.push(settingsPath)

    let number = 0
    const submit: WorkSink['submit'] = (apply) => {
      const observation: Observation = {
        ...{ source: `coding:${agent.id}`, identity: `long:${runId}:${number++}` },
        apply: ({ sqlite, now }) => apply(sqlite, now),
      }
      return ingest.submit(observation)
    }

    let host: ClaudeHost | null = null
    const clock = new NoClock()
    const asker =
      agent.permission === 'workspace-write'
        ? this.askerOf(entry, agent, {
            ...{ jobId, label: driver.label, folder, clock, box: box?.questions },
            long: {
              tell: (text) => void host?.say(text),
              open: (open) => host?.cardsOpen(open),
              asks: (id, waits) => keeper.asks(id, waits),
              rulesHold: () => holds(this.rules.read(folder)),
            },
          })
        : null
    const keeper = new WorkKeeper(runId, { submit, onError })
    this.keepers.set(runId, keeper)
    this.taskStops.set(runId, (id) => host?.stopTask(id) ?? Promise.resolve('gone'))
    const own = new OwnAgents(folder)
    const forgotten = new Forgotten({
      work: () => keeper.state.value(new Date().toISOString()),
      ask: (question, options) =>
        this.questions.ask({ agentId: agent.id, runId, question, options }),
      stop: (tasks) => host?.stopTasks(tasks),
      afterMs: this.deps.forgottenMs,
    })

    /** Told to this program and not read yet. */
    let told: LiveMessage[] = []
    /** Read by it, and not stored as read yet: told again now, it would answer them twice (docs/bugs/v2.md, NEW RB-2). */
    const storing = new Set<LiveMessage>()
    const same = (a: LiveMessage) => (b: LiveMessage) =>
      a.messageId === b.messageId && a.input === b.input
    const look = () => {
      if (!host?.open) return
      const gone = told.filter((one) => !db.read((sqlite) => stillWaits(sqlite, one)))
      told = told.filter((one) => !gone.includes(one))
      for (const one of gone) host.say(`${TAKEN_BACK}${one.told}`)
      for (const one of db.read((sqlite) => liveMessages(sqlite, turnId))) {
        if ([...told, ...storing].some(same(one))) continue
        const read = () => {
          // Taken back before it was read: it is nobody's any more.
          if (!told.some(same(one))) return
          told = told.filter((other) => !same(one)(other))
          storing.add(one)
          submit((sqlite, now) => messageRead(sqlite, turnId, one, now))
            .catch((error: unknown) => onError?.(error))
            .finally(() => storing.delete(one))
        }
        if (host.say(`${WHILE_YOU_WORK}${one.told}`, read)) told.push(one)
      }
    }
    const unlisten = ingest.onCommitted((events) => {
      if (events.some((event) => LOOK_AFTER.test(event.type))) look()
    })

    let over = false
    return {
      ...{
        settingsPath,
        env: { ...long.env, [MARK]: newMark() },
        note: long.note(agent.longBackground),
        asks: asker !== null,
      },
      createParser: (options) =>
        long.createParser(options, {
          record: (value) =>
            each(
              onError,
              () => places.record(value),
              // Before the host: a question may name an agent of this record.
              () => own.record(value),
              () => keeper.record(value) && forgotten.look(),
              () => host?.record(value),
            ),
          result: () => each(onError, () => host?.result()),
        }),
      first: (prompt) => {
        host?.end()
        told = []
        host = new ClaudeHost({ asker, onError, sender: (id) => own.of(id) })
        return host.first(prompt)
      },
      attach: (input) => {
        host?.attach(input)
        look()
      },
      stop: () => host?.stop(),
      end: (isWell = false) => {
        if (over) return
        over = true
        each(
          onError,
          unlisten,
          () => forgotten.end(),
          () => host?.end(),
          () => clock.stop(),
          () => this.endAsker(runId),
          () => keeper.end(isWell),
          () => this.keepers.delete(runId),
          () => this.taskStops.delete(runId),
          () => places.close(),
        )
      },
    }
  }
}
