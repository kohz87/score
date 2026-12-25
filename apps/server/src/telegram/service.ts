import { randomUUID } from 'node:crypto'
import type { ApprovalReadOptions } from '../domain/approval-store.ts'
import type { TellState } from '../domain/telling/phone.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import type { MediaStore } from '../media/store.ts'
import type { PinnedDeps } from '../net/pinned-client.ts'
import { isWorking, lookForAnswers } from './answers.ts'
import { TelegramError, telegramOf, type Telegram, type TokenStore } from './api.ts'
import { createBell } from './bell.ts'
import { createDownloads } from './downloads.ts'
import { giveUpOld } from './old.ts'
import type { Lane } from './outbox.ts'
import { listens, pollOnce, REFUSALS, stopAsking } from './poll.ts'
import { pressOnce, type PressDeps } from './press.ts'
import { sendOnce, type SendDeps } from './send.ts'
import { botOf, tidyTelegram, type Bot } from './store.ts'
import { showTells, someUnshown, stateOfTell } from './tells.ts'
import { lookForWaiting } from './waiting.ts'
import { workOnce, type WorkDeps } from './work.ts'

// The bot at work (RT.U5-2): one loop fetches, one deals with what came and looks for answers, and two send, words and files.
// Everything they know stands in the database, so a restart goes on where the last one stopped.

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
/** An agent that wrote to the person waits so long to hear that it went. */
const SETTLE_MS = 5_000
/** So many things in one go, before answers are looked for again. */
const AT_ONCE = 20

export interface TelegramDeps
  extends Omit<WorkDeps, 'onError'>, Omit<PressDeps, 'db' | 'clock'>, Pick<SendDeps, 'readFile'> {
  keys: TokenStore
  media: Pick<MediaStore, 'store'>
  ingest: Pick<Ingest, 'onCommitted' | 'submit'>
  approvals: () => ApprovalReadOptions
  onError(this: void, error: unknown): void
  /** Tests: how long an agent waits to hear that its message went. */
  settleMs?: number | undefined
  /** Tests and fake mode: a made-up network. */
  net?: PinnedDeps | undefined
}
export type TelegramService = ReturnType<typeof createTelegramService>

const backOff = (failures: number) => Math.min(1000 * 2 ** Math.min(failures, 10), TROUBLE_MAX_MS)

export function createTelegramService(deps: TelegramDeps) {
  const { db, clock, keys, net, onError } = deps
  const closed = new AbortController()
  const toPoll = createBell()
  const toDeal = createBell()
  const toSend = { words: createBell(), files: createBell() }
  const downloads = createDownloads(deps.media)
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
      if (came > 0) toDeal.ring()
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

  /** Only the little wheel on a button waits for these; what was decided stands already. */
  const wheels = new Set<Promise<unknown>>()

  /** How the messages of agents went, on those messages in Score; also after an unlink, which ends them. */
  async function show(): Promise<void> {
    if (!db.read(someUnshown)) return
    await deps.ingest.submit({
      ...{ source: 'telling', identity: randomUUID() },
      apply: ({ sqlite, now: at }) => showTells(sqlite, at),
    })
  }

  /** Deals with all that can be done now; answers with how long until there may be more. */
  async function deal(): Promise<number | null> {
    const { signal } = closed
    await show()
    const { bot, telegram } = now()
    awake = Boolean(bot?.person && telegram)
    if (!bot?.person || !telegram) return null
    const at = clock()
    if (at - tidiedAt > TIDY_MS || at < tidiedAt) {
      tidiedAt = at
      db.tx((sqlite) => {
        tidyTelegram(sqlite, at)
        giveUpOld(sqlite, new Date(at).toISOString())
      })
    }
    let work: boolean | number = true
    for (let i = 0; i < AT_ONCE && work === true && !signal.aborted; i += 1) {
      // One that came meanwhile goes before the next message.
      for (let press = await pressOnce(deps); press; press = await pressOnce(deps)) {
        const wheel = telegram
          .answerPress(press.pressId, press.said, signal)
          .catch(() => undefined)
          .finally(() => wheels.delete(wheel))
        wheels.add(wheel)
      }
      work = await workOnce(deps, downloads, (bundle, place) => {
        void downloads.bring(telegram, bundle, place, signal).then(() => {
          if (!signal.aborted) toDeal.ring()
        })
      })
    }
    db.tx((sqlite) => {
      const fresh = botOf(sqlite)
      if (!fresh?.person) return
      // First how a question ended, then what came of it.
      lookForWaiting(sqlite, fresh, { ...deps.approvals(), now: clock() })
      lookForAnswers(sqlite, new Date(clock()).toISOString())
    })
    toSend.words.ring()
    toSend.files.ring()
    if (work === true) return 0
    return Math.max(0, Math.min(clock() + LOOK_MS, work === false ? Infinity : work) - clock())
  }

  /** Sends what may go now; answers with how long to wait (null: until there is something). */
  async function send(lane: Lane): Promise<number | null> {
    const { signal } = closed
    const { bot, telegram } = now()
    if (!bot?.person || !telegram || bot.trouble !== null) return null
    const sent = await sendOnce(deps, telegram, lane, signal)
    if (sent === true) refused.send = 0
    if (db.read(someUnshown)) toDeal.ring()
    if (sent instanceof TelegramError) {
      refused.send += 1
      if (refused.send >= REFUSALS) {
        refused.send = 0
        await stopAsking(db, telegram, bot, sent, signal)
      }
    }
    const until = lane === 'words' ? await showTyping(telegram, bot.person.id) : []
    if (sent !== false) until.push(typeof sent === 'number' ? sent : clock())
    return until.length === 0 ? null : Math.max(0, Math.min(...until) - clock())
  }

  /** Every step once and one after the other, as the tests want it. */
  async function tend(): Promise<number | null> {
    const waits = [await deal(), await send('words'), await send('files')]
    await Promise.all(wheels)
    return waits.reduce((a, b) => (a === null ? b : b === null ? a : Math.min(a, b)))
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
    if (awake) toDeal.ring()
  })
  return {
    poll,
    tend,
    send,
    start(): void {
      loops ??= Promise.all([
        loop(toPoll, poll, 0),
        loop(toDeal, deal, BREATH_MS),
        loop(toSend.words, () => send('words'), BREATH_MS),
        loop(toSend.files, () => send('files'), BREATH_MS),
      ])
    },
    async stop(): Promise<void> {
      unlisten()
      closed.abort()
      await loops
    },
    /** How a message of an agent went, once it went or after a moment. */
    async settled(id: string): Promise<TellState> {
      const end = Date.now() + (deps.settleMs ?? SETTLE_MS)
      for (;;) {
        const state = db.read((sqlite) => stateOfTell(sqlite, id))
        if (state !== 'waits' || Date.now() >= end || closed.signal.aborted) return state
        await createBell().wait(BREATH_MS, closed.signal)
      }
    },
    /** The bot, its link or its trouble is another one now. */
    changed(): void {
      refused.poll = refused.send = failures = 0
      current.abort()
      toPoll.ring()
      toDeal.ring()
      toSend.words.ring()
      toSend.files.ring()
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
