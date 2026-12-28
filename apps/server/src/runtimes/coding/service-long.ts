import { join } from 'node:path'
import type { LongWork, LongWorkOutput } from '@score/contract'
import {
  liveMessages,
  messageRead,
  stillWaits,
  type LiveMessage,
} from '../../domain/live-messages.ts'
import type { Observation } from '../../hub/ingest.ts'
import { NoClock } from './asks/turn-clock.ts'
import type { ProgramInput } from './coding-socket.ts'
import { ClaudeHost } from './long-work/host.ts'
import { BackgroundPlaces } from './long-work/slots.ts'
import { readOutput, readWork, WorkKeeper, type WorkSink } from './long-work/work-store.ts'
import { writeSettings } from './run-files.ts'
import { CodingRuntimeAsks, type Driver } from './service-asks.ts'
import type { ActiveRun } from './service-types.ts'
import type { StoredCodingAgent } from './store.ts'
import type { LineParser } from './types.ts'

/** Before what the person writes meanwhile, so that no text of theirs is taken for a command of the program (`/goal`). */
const WHILE_YOU_WORK = 'The person writes, while you work:\n\n'
const TAKEN_BACK =
  'The person has taken back a message they sent you while you worked. Leave it out of what you do:\n\n'
/** After these it may be that a message waits, or that one doesn't any more. */
const LOOK_AFTER = /^(?:message\.|brief\.|agent\.updated$|job\.upserted$|system\.status$)/

/** One long turn (LW-2), whichever launch it takes. */
export interface LongTurn {
  settingsPath: string | null
  env: Readonly<Record<string, string>>
  note: string
  /** Whether its questions go to the person. */
  asks: boolean
  createParser(options: { cwd: string }): LineParser
  /** What goes in as the program starts. Each launch begins here. */
  first(prompt: string): string
  attach(input: ProgramInput): void
  stop(): void
  /** Any number of times. */
  end(): void
}

/** Long work of an agent: only behind its own switch, which is off for all (`coding_agents.long_work`). */
export abstract class CodingRuntimeLong extends CodingRuntimeAsks {
  private readonly keepers = new Map<string, WorkKeeper>()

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

  /** Null: an ordinary turn. Only what a person asks for in a chat may work long: somebody has to be there to stop it. */
  protected async longOf(
    entry: ActiveRun,
    agent: StoredCodingAgent,
    driver: Driver,
    folder: string,
    temporary: string[],
  ): Promise<LongTurn | null> {
    const { long } = driver
    const { db, home, ingest, onError } = this.deps
    if (!agent.longWork || !long || entry.owner || !ingest.onCommitted) return null
    const jobId = this.watchedJob(entry)
    if (jobId === null) return null
    const { version } = await this.deps.locator.detect(driver)
    if (version === null || !long.versions.includes(version)) {
      entry.cantLong = true
      return null
    }
    const { runId, turnId } = entry
    // First what may fail, as nothing has to be cleared away yet.
    const places = new BackgroundPlaces(join(home, 'coding', agent.id, `places-${runId}`))
    const settingsPath = writeSettings(home, agent.id, {
      name: `claude-settings-${runId}.json`,
      content: long.settings(this.denyPaths(), this.denyFiles(), places.hook()),
    })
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
            ...{ jobId, label: driver.label, folder, clock },
            long: {
              tell: (text) => void host?.say(text),
              open: (open) => host?.cardsOpen(open),
            },
          })
        : null
    const keeper = new WorkKeeper(runId, { submit, onError })
    this.keepers.set(runId, keeper)

    /** Told to this program and not read yet. */
    let told: LiveMessage[] = []
    const same = (a: LiveMessage) => (b: LiveMessage) =>
      a.messageId === b.messageId && a.input === b.input
    const look = () => {
      if (!host?.open) return
      const gone = told.filter((one) => !db.read((sqlite) => stillWaits(sqlite, one)))
      told = told.filter((one) => !gone.includes(one))
      for (const one of gone) host.say(`${TAKEN_BACK}${one.input}`)
      for (const one of db.read((sqlite) => liveMessages(sqlite, turnId))) {
        if (told.some(same(one))) continue
        const read = () => {
          // Taken back before it was read: it is nobody's any more.
          if (!told.some(same(one))) return
          told = told.filter((other) => !same(one)(other))
          submit((sqlite, now) => messageRead(sqlite, turnId, one, now)).catch((error: unknown) =>
            onError?.(error),
          )
        }
        if (host.say(`${WHILE_YOU_WORK}${one.input}`, read)) told.push(one)
      }
    }
    const unlisten = ingest.onCommitted((events) => {
      if (events.some((event) => LOOK_AFTER.test(event.type))) look()
    })

    let over = false
    return {
      ...{ settingsPath, env: long.env, note: long.note, asks: asker !== null },
      createParser: (options) =>
        long.createParser(options, {
          record: (value) => {
            places.record(value)
            keeper.record(value)
            host?.record(value)
          },
          result: () => host?.result(),
        }),
      first: (prompt) => {
        host?.end()
        told = []
        host = new ClaudeHost({ asker, onError })
        return host.first(prompt)
      },
      attach: (input) => {
        host?.attach(input)
        look()
      },
      stop: () => host?.stop(),
      end: () => {
        if (over) return
        over = true
        unlisten()
        host?.end()
        clock.stop()
        this.endAsker(runId)
        keeper.end()
        this.keepers.delete(runId)
        places.close()
      },
    }
  }
}
