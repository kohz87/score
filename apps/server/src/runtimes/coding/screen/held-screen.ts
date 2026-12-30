import type { AppWay } from '../../../desks/app-ways.ts'
import { BrowserError } from '../../../desks/browser/types.ts'
import { errorWords } from '../../../desks/desktop/actions.ts'
import { DesktopError } from '../../../desks/desktop/types.ts'
import { DeskError } from '../../../desks/types.ts'
import type { DeskPart, DeskUser } from '../../score/browser-desks.ts'
import { PERSON_WAIT_MS } from '../../score/tools/person-waits.ts'
import type { Clock } from '../../score/types.ts'
import type { ScreenAnswer, ScreenPicture, ScreenTool, ScreenTurn } from './types.ts'

// What the browser and the Linux desktop of a turn have in common (decisions 249 and 263): who acts, on which desk and for which app
// comes from the turn and never from a call; one call after another; and nothing while a person has the screen.

/** Its message is a sentence for the agent and the person. */
export class AppError extends Error {}

/** The app that this turn works on. */
export interface TurnApp {
  /** Runs it, if it doesn't run. `fresh`: anew; `newData`: that too, with a new database. Throws `AppError`. */
  start(how: { fresh: boolean; newData: boolean }, signal: AbortSignal): Promise<AppWay>
  /** Why it doesn't run any more, or null. */
  gone(): string | null
  end(): Promise<void>
}

export interface Finding {
  title: string
  severity: 'high' | 'medium' | 'low'
  steps: string
  shouldBe: string
  /** Path in the app. */
  page: string
  width: number
  height: number
}

export interface HeldDeps {
  user: DeskUser
  part: Pick<DeskPart, 'open' | 'act' | 'operate' | 'waitForAgent' | 'personDrives' | 'told'>
  desk: { lend(way: AppWay): void; end(): Promise<void> }
  app: TurnApp
  /** Null: this turn has the agent's screen from now on; else the sentence why not. */
  take(): string | null
  /** Every word of a page goes through it. */
  toolText(bytes: Buffer): string
  /** Keeps a step for the person who watches. `page` is null on a desktop. */
  step(
    caption: string,
    page: { address: string; title: string } | null,
    picture?: ScreenPicture,
  ): Promise<void>
  findings: {
    /** Its number, or the sentence why it isn't noted. */
    add(finding: Finding, picture: ScreenPicture): Promise<number | string>
    /** Null: it is noted; else the sentence why not. */
    again(
      look: { number: number; fixed: boolean; page: string; width: number },
      picture: ScreenPicture,
    ): Promise<string | null>
  }
  clock: Pick<Clock, 'sleep'>
}

/** What was done is kept and told only when it is known that no person had the desk meanwhile. */
export type Done = () => ScreenAnswer | Promise<ScreenAnswer>

export interface HeldKind<Call extends { do: string }, Step> {
  tools: readonly ScreenTool[]
  /** Starts the app for this call, and how; null: it doesn't. */
  starts(call: Call): { fresh: boolean; newData: boolean } | null
  /** The app is there for it from now on. */
  lent(site: string): void
  /** Why this call can do nothing now, or null. */
  refused(call: Call): string | null
  /** Whether it may start the desk, too. */
  mayOpen(call: Call): boolean
  /** `DeskPart.act`, or `operate`, of this turn's desk. */
  act(
    signal: AbortSignal,
    work: (step: Step) => Promise<Done>,
  ): Promise<{ whole: true; answer: Done } | { whole: false } | null>
  work(step: Step, call: Call): Promise<Done>
  /** A person had it: what was seen before counts no more. `told`: the agent hears of it, so no look has to say it. */
  forget(told: boolean): void
  /** One that needs no desk; null: it does. */
  beside?(call: Call, signal: AbortSignal): Promise<ScreenAnswer> | null
  /** A person used it in between, or takes it just now. */
  words: { used: string; taken: string }
}

const GONE = 'The screen isn’t there any more. Go on without it.'
const STILL_USED = 'A person is still using this screen. Go on without it, or try again later.'

export const failed = (text: string): ScreenAnswer => ({ text, failed: true })
export const pictured = (text: string, { type, bytes }: ScreenPicture): ScreenAnswer => ({
  text,
  ...(type === 'image/png' ? { png: bytes } : { jpeg: bytes }),
})

export function holdScreen<Call extends { do: string }, Step>(
  deps: HeldDeps,
  kind: HeldKind<Call, Step>,
): ScreenTurn {
  const { user, part, desk, app } = deps
  const id = user.agentId
  const over = new AbortController()
  let touched = false
  /** What a call hears once it is over. */
  let gone = GONE
  let ending: Promise<void> | null = null
  /** One call after another. */
  let turn: Promise<unknown> = Promise.resolve()

  function hears(words: string): ScreenAnswer {
    kind.forget(true)
    part.told(id, user)
    return failed(words)
  }

  async function waitForPerson(signal: AbortSignal): Promise<ScreenAnswer> {
    const enough = new AbortController()
    const ends = AbortSignal.any([signal, enough.signal])
    await Promise.race([part.waitForAgent(id, ends), deps.clock.sleep(PERSON_WAIT_MS, ends)])
      .catch(() => undefined)
      .finally(() => enough.abort())
    if (signal.aborted) return failed(gone)
    if (!part.personDrives(id)) return hears(kind.words.used)
    // How it is after that person, the next look says.
    kind.forget(false)
    return failed(STILL_USED)
  }

  async function run(call: Call, signal: AbortSignal): Promise<ScreenAnswer> {
    if (signal.aborted) return failed(gone)
    const beside = kind.beside?.(call, signal)
    if (beside) return beside
    const how = kind.starts(call)
    if (how !== null || kind.mayOpen(call)) {
      const not = deps.take()
      if (not !== null) return failed(not)
      touched = true
    }
    if (how !== null) {
      const way = await app.start(how, signal)
      desk.lend(way)
      kind.lent(way.site)
    }
    const refused = kind.refused(call)
    if (refused !== null) return failed(refused)
    if (part.personDrives(id)) return waitForPerson(signal)
    if (kind.mayOpen(call)) await part.open(id, user, signal)
    signal.throwIfAborted()
    const done = await kind.act(signal, (step) => kind.work(step, call))
    if (done === null) return waitForPerson(signal)
    // Nothing of what a person does there is kept: no text, no title, no picture.
    if (!done.whole) {
      return hears(kind.words.taken)
    }
    return done.answer()
  }

  return {
    tools: kind.tools,
    call(name, input, given) {
      const signal = AbortSignal.any([given, over.signal])
      const call = { do: name, ...(input as object) } as Call
      const mine = turn.then(async (): Promise<ScreenAnswer> => {
        try {
          return await run(call, signal)
        } catch (error) {
          if (signal.aborted) return failed(gone)
          if (error instanceof DesktopError) return failed(errorWords(error))
          if ([BrowserError, DeskError, AppError].some((one) => error instanceof one))
            return failed((error as Error).message)
          throw error
        }
      })
      turn = mine.catch(() => undefined)
      return mine.then((answer) => ({
        ...answer,
        text: deps.toolText(Buffer.from(answer.text)),
      }))
    },
    end(why) {
      if (why !== undefined && !over.signal.aborted) gone = why
      over.abort()
      ending ??= turn.then(async () => {
        if (!touched) return
        // The desk first: nothing may still ask the app for something while it goes.
        try {
          await desk.end()
        } finally {
          await app.end()
        }
      })
      return ending
    },
  }
}
