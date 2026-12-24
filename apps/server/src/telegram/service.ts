import type { ApprovalReadOptions } from '../domain/approval-store.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import type { PinnedDeps } from '../net/pinned-client.ts'
import { isWorking, lookForAnswers } from './answers.ts'
import { TelegramError, telegramOf, type Telegram, type TokenStore } from './api.ts'
import { createBell } from './bell.ts'
import { listens, pollOnce, REFUSALS, stopAsking } from './poll.ts'
import { pressOnce, type PressDeps } from './press.ts'
import { sendOnce, type SendDeps } from './send.ts'
import { botOf, tidyTelegram, type Bot } from './store.ts'
import { lookForWaiting } from './waiting.ts'
import { workOnce, type WorkDeps } from './work.ts'

// The bot at work (RT.U5-2): one loop fetches, one deals with what came, looks for answers and sends. Everything they know
// stands in the database, so a restart goes on where the last one stopped.

const LONG_POLL_S = 25
const TYPING_MS = 4500
/** After this long the person knows that it takes a while. */
const TYPING_FOR_MS = 10 * 60_000
/** The stream says something with every word an agent writes. */
const BREATH_MS = 250
/** Things also begin to wait without anything being said about it (a question of Code). */
const LOOK_MS = 15_000
const TIDY_MS = 60 * 60_000
const TROUBLE_MAX_MS = 60_000

export interface TelegramDeps
  extends Omit<WorkDeps, 'onError'>, Omit<PressDeps, 'db' | 'clock'>, Pick<SendDeps, 'readFile'> {
  keys: TokenStore
  ingest: Pick<Ingest, 'onCommitted'>
  approvals: () => ApprovalReadOptions
  onError(this: void, error: unknown): void
  /** Tests and fake mode: a made-up network. */
  net?: PinnedDeps | undefined
}
export type TelegramService = ReturnType<typeof createTelegramService>

const backOff = (failures: number) => Math.min(1000 * 2 ** Math.min(failures, 10), TROUBLE_MAX_MS)

export function createTelegramService(deps: TelegramDeps) {
  const { db, clock, keys, net, onError } = deps
  const closed = new AbortController()
  const toPoll = createBell()
  const toTend = createBell()
  let known: { sealed: string; telegram: Telegram | null } | undefined
  const refused = { poll: 0, send: 0 }
  let failures = 0
  let typedAt = 0
  let tidiedAt = 0
  let awake = false

  const telegramFor = (bot: Bot): Telegram | null => {
    if (known?.sealed !== bot.keySealed)
      known = { sealed: bot.keySealed, telegram: telegramOf(keys, bot.keySealed, net) }
    return known.telegram
  }
  const now = () => {
    const bot = db.read(botOf)
    return { bot, telegram: bot && telegramFor(bot) }
  }

  // One question for updates at a time: Telegram ends the older of two.
  let asking = Promise.resolve()
  let current = new AbortController()
  const alone = <T>(ask: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const turn = asking.then(() => {
      current = new AbortController()
      return ask(AbortSignal.any([current.signal, closed.signal]))
    })
    asking = turn.then(
      () => undefined,
      () => undefined,
    )
    return turn
  }

  /** Fetches once; answers with how long to wait before the next time (null: until something changes). */
  async function poll(waitS = LONG_POLL_S): Promise<number | null> {
    const { bot, telegram } = now()
    if (!bot || !telegram || !listens(bot, clock())) return null
    try {
      const { came, moved } = await alone((signal) => pollOnce(deps, telegram, bot, waitS, signal))
      failures = 0
      refused.poll = 0
      if (came > 0) toTend.ring()
      return came > 0 && !moved ? TROUBLE_MAX_MS : 0
    } catch (error) {
      if (closed.signal.aborted) return null
      if (!(error instanceof TelegramError)) {
        // Interrupted: something about the bot has changed.
        if (error instanceof DOMException && error.name === 'AbortError') return 0
        throw error
      }
      if (error.kind === 'refused') {
        refused.poll += 1
        if (refused.poll >= REFUSALS) {
          refused.poll = 0
          await stopAsking(db, telegram, bot, error, closed.signal)
          return null
        }
      }
      failures += 1
      return Math.max(error.retryAfterMs ?? 0, backOff(failures))
    }
  }

  /** Deals with all that can be done now; answers with how long until there may be more. */
  async function tend(): Promise<number | null> {
    const { signal } = closed
    const { bot, telegram } = now()
    awake = Boolean(bot?.person && telegram)
    if (!bot?.person || !telegram) return null
    const at = clock()
    if (at - tidiedAt > TIDY_MS || at < tidiedAt) {
      tidiedAt = at
      db.tx((sqlite) => tidyTelegram(sqlite, at))
    }
    for (let press = await pressOnce(deps); press; press = await pressOnce(deps))
      // Only the little wheel on the button waits for this; what was decided stands already.
      await telegram.answerPress(press.pressId, press.said, signal).catch(() => undefined)
    const until: number[] = [clock() + LOOK_MS]
    const work = await workOnce(deps, telegram, signal)
    if (typeof work === 'number') until.push(work)
    db.tx((sqlite) => {
      const fresh = botOf(sqlite)
      if (!fresh?.person) return
      // First how a question ended, then what came of it.
      lookForWaiting(sqlite, fresh, { ...deps.approvals(), now: clock() })
      lookForAnswers(sqlite, new Date(clock()).toISOString())
    })
    if (bot.trouble === null) {
      const sent = await sendOnce(deps, telegram, signal)
      if (sent === true) refused.send = 0
      if (sent instanceof TelegramError) {
        refused.send += 1
        if (refused.send >= REFUSALS) {
          refused.send = 0
          await stopAsking(db, telegram, bot, sent, signal)
        }
      }
      if (sent !== false) until.push(typeof sent === 'number' ? sent : clock())
      until.push(...(await showTyping(telegram, bot.person.id)))
    }
    return Math.max(0, Math.min(...until, work === true ? 0 : Infinity) - clock())
  }

  async function showTyping(telegram: Telegram, chat: number): Promise<number[]> {
    const at = clock()
    const since = new Date(at - TYPING_FOR_MS).toISOString()
    if (!db.read((sqlite) => isWorking(sqlite, since))) return []
    if (at - typedAt >= TYPING_MS) {
      typedAt = at
      await telegram.typing(chat, closed.signal).catch(() => undefined)
    }
    return [typedAt + TYPING_MS]
  }

  async function loop(
    bell: ReturnType<typeof createBell>,
    step: () => Promise<number | null>,
    breath: number,
  ): Promise<void> {
    const { signal } = closed
    let broke = 0
    while (!signal.aborted) {
      let wait: number | null
      try {
        wait = await step()
        broke = 0
      } catch (error) {
        if (signal.aborted) return
        onError(error)
        broke += 1
        wait = backOff(broke)
      }
      if (wait === null || wait > 0) await bell.wait(wait, signal)
      if (breath > 0) await createBell().wait(breath, signal)
    }
  }

  let loops: Promise<unknown> | undefined
  const unlisten = deps.ingest.onCommitted(() => {
    if (awake) toTend.ring()
  })
  return {
    poll,
    tend,
    start(): void {
      loops ??= Promise.all([loop(toPoll, poll, 0), loop(toTend, tend, BREATH_MS)])
    },
    async stop(): Promise<void> {
      unlisten()
      closed.abort()
      await loops
    },
    /** The bot, its link or its trouble is another one now. */
    changed(): void {
      refused.poll = refused.send = failures = 0
      current.abort()
      toPoll.ring()
      toTend.ring()
    },
    /** Takes all that Telegram still has, so that nothing written before this moment counts for whoever is linked after it. */
    async drain(): Promise<void> {
      current.abort()
      await alone(async (signal) => {
        for (let round = 0; round < 100; round += 1) {
          const { bot, telegram } = now()
          if (!bot || !telegram) return
          const { came, moved } = await pollOnce(deps, telegram, bot, 0, signal)
          if (came === 0 || !moved) return
        }
        throw new HttpError(503, 'busy', 'Telegram still has many messages. Try again in a moment.')
      })
    },
    unreached: () => failures >= 2,
  }
}
