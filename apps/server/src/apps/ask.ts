import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AppAskRequest, AppAskResponse, ModelChoice } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { providerRef } from '../domain/model-provider-ref.ts'
import { teamPausedAt } from '../domain/team-pause.ts'
import { todayKey } from '../domain/reports-time.ts'
import { HttpError } from '../errors.ts'
import { redactKeys } from '../redact-keys.ts'
import { outputLimit, requestTokens } from '../runtimes/score/context.ts'
import { bookFailure, problemOf, readReply, type Reply } from '../runtimes/score/read-reply.ts'
import {
  ModelError,
  TurnError,
  type Clock,
  type ModelProvider,
  type ModelRequest,
  type PriceCall,
  type ProviderFor,
  type Usage,
} from '../runtimes/score/types.ts'
import { mostOf, reserve, settle, settleOpen, type CallEnd } from './ask-limit.ts'
import { askingOf } from './store.ts'

// An app's question to a model: one question, one answer, never more than the day's limit (RT.U3-6).

const SYSTEM = 'You answer a small app. You have no tools.'
const ANSWER_TOKENS = 4_000
const ANSWER_WITHIN_MS = 60_000
const AT_ONCE_PER_APP = 2
const AT_ONCE = 4

/** All that differs between two questions. It has no field for tools, a history, a chat or an app (invariant U3-6c). */
export interface AppQuestion {
  model: string
  prompt: string
  maxOutputTokens: number
}
export const requestOf = ({
  model,
  prompt,
  maxOutputTokens,
}: AppQuestion): Omit<ModelRequest, 'signal'> => ({
  ...{ model, maxOutputTokens, system: SYSTEM },
  messages: [{ role: 'user', parts: [{ kind: 'text', text: prompt }] }],
  ...{ tools: [], effort: null, replay: null },
})

export interface AskerDeps {
  db: ScoreDb
  clock: Clock
  provider: ProviderFor
  priceCall: PriceCall
  /** How many tokens the model takes; null when nobody knows. */
  windowOf(this: void, model: ModelChoice): number | null
  /** Why Score starts no work now, or null. */
  frozen(this: void): string | null
  onError(this: void, error: unknown): void
}
export interface Asker {
  /** `signal`: nobody waits for the answer any more. What the question used counts all the same. */
  ask(appId: string, question: AppAskRequest, signal: AbortSignal): Promise<AppAskResponse>
  /** Ends what is being asked, and waits until that is stored. */
  close(): Promise<void>
}

const refused = (reason: string): AppAskResponse => ({ status: 'refused', reason })
/** Also while everyone is paused: that is for the person to know, and Score's own row says it. */
const NOT_NOW = 'Score starts no new work right now.'
const NO_ANSWER = 'The model didn’t answer.'
const TURNED_OFF = 'This app may not ask a model. Turn it on in the app’s settings.'
/** Of a version that waits, and of an older one in a tab that is still open. */
const NOT_IN_USE = 'This version of the app isn’t the one in use, so it can’t ask a model.'

/** A question that may be sent: its row is stored. */
interface Admitted {
  id: string
  provider: ModelProvider
  model: ModelChoice
  /** The provider's address. It is no business of the app's. */
  origin: string
  request: Omit<ModelRequest, 'signal'>
}

/** The one asker of this server. Making it ends what an earlier run of the server left open. */
export function createAsker(deps: AskerDeps): Asker {
  const { db, clock, priceCall, onError } = deps
  const now = () => new Date(clock.now()).toISOString()
  const closing = new AbortController()
  const running = new Map<Promise<unknown>, string>()
  db.tx((sqlite) => settleOpen(sqlite, now()))

  /** Every check and the row, in one transaction. A sentence: it may not be asked, and nothing is stored. */
  function admit(
    sqlite: DatabaseSync,
    appId: string,
    { version, prompt }: AppAskRequest,
  ): Admitted | string {
    const { version: running, asksModel, model, limits } = askingOf(sqlite, appId)
    if (version !== running) return NOT_IN_USE
    if (teamPausedAt(sqlite) !== null) return NOT_NOW
    if (!asksModel) return TURNED_OFF
    if (model === null) return 'Choose a model for this app.'
    const origin = providerRef(sqlite, model.providerId)?.origin
    if (origin === undefined)
      return 'The provider of this app’s model was removed. Choose another model.'
    let provider: ModelProvider
    try {
      provider = deps.provider(model.providerId)
    } catch (error) {
      if (!(error instanceof TurnError)) throw error
      return 'The provider of this app’s model has no key that Score can use. Add it in Settings, Connections.'
    }
    const maxOutputTokens = Math.min(ANSWER_TOKENS, outputLimit(deps.windowOf(model)))
    const request = requestOf({ model: model.model, prompt: redactKeys(prompt), maxOutputTokens })
    const estimated = requestTokens(request.system, request.messages)
    const need = mostOf(priceCall, model, estimated, maxOutputTokens)
    const id = randomUUID()
    const row = { id, appId, day: todayKey(clock.now()), at: now(), model, need }
    return reserve(sqlite, row, limits) ?? { id, provider, model, origin, request }
  }

  async function play(
    { id, provider, model, origin, request }: Admitted,
    appId: string,
    signal: AbortSignal,
  ): Promise<AppAskResponse> {
    const stop = AbortSignal.any([signal, closing.signal])
    const reply = await inTime(clock, stop, (halt) =>
      // Nothing is shown while it is written: the app gets the whole answer or none.
      readReply(
        provider,
        { store: { show: async () => {}, think: async () => {} }, clock },
        halt,
        { bytes: 0, any: false },
        request,
      ),
    )
    const end = await endOf(reply, stop, (usage) => priceCall({ ...model, usage }))
    // With the end, in one transaction: turned off or deleted meanwhile, the app gets nothing, but the cost counts.
    const mayHear = db.tx((sqlite) => {
      settle(sqlite, id, end, now())
      return stillAsks(sqlite, appId)
    })
    return mayHear ? answerOf(reply, origin) : refused(TURNED_OFF)
  }

  return {
    async ask(appId, question, signal) {
      const mine = [...running.values()].filter((one) => one === appId).length
      if (closing.signal.aborted || deps.frozen() !== null) return refused(NOT_NOW)
      if (signal.aborted) return refused(NO_ANSWER)
      if (mine >= AT_ONCE_PER_APP || running.size >= AT_ONCE)
        return refused('Other questions are still being answered. Ask again in a moment.')
      // On disk before a call that costs money: after a power cut the row must be there.
      const admitted = db.durableTx((sqlite) => admit(sqlite, appId, question))
      if (typeof admitted === 'string') return refused(admitted)
      const work = play(admitted, appId, signal).catch((error: unknown) => {
        // The row stays as it is and counts whole; the next start ends it.
        onError(error)
        return refused(NO_ANSWER)
      })
      running.set(work, appId)
      try {
        return await work
      } finally {
        running.delete(work)
      }
    },
    async close() {
      closing.abort(new Error('Score is closing'))
      await Promise.all(running.keys())
    },
  }
}

/** Runs the call with a signal that also ends it when it takes too long. */
async function inTime(
  clock: Clock,
  stop: AbortSignal,
  call: (halt: AbortSignal) => Promise<Reply>,
): Promise<Reply> {
  const late = new AbortController()
  const over = new AbortController()
  clock.sleep(ANSWER_WITHIN_MS, over.signal).then(
    () => late.abort(new ModelError('timeout', { answered: true })),
    () => {},
  )
  try {
    return await call(AbortSignal.any([stop, late.signal]))
  } finally {
    over.abort()
  }
}

/** What the call used, by the provider's own numbers. Without them it is unknown, never nothing (invariant U3-6b). */
async function endOf(
  reply: Reply,
  stop: AbortSignal,
  price: (usage: Usage) => ReturnType<PriceCall>,
): Promise<CallEnd> {
  if (reply.kind === 'too_long') return { status: 'unknown' }
  if (reply.kind === 'error') {
    let rejected = false
    const endCall = async (_: number, { outcome }: { outcome: string }) => {
      rejected = outcome === 'rejected'
    }
    await bookFailure({ endCall }, 0, reply, stop)
    return { status: rejected ? 'failed' : 'unknown' }
  }
  const { usage } = reply.finish
  // Every question has a system text, so an input of nothing is no number either.
  if (!usage || usage.input <= 0) return { status: 'unknown' }
  const tokens = usage.input + usage.output
  if (!Number.isSafeInteger(tokens) || usage.output < 0) return { status: 'unknown' }
  const cost = price(usage)
  return { status: 'done', tokens, usd: cost.kind === 'unknown' ? null : cost.usd }
}

/** What the app hears: words of the model without a key or the address, or a sentence of Score's own. */
function answerOf(reply: Reply, origin: string): AppAskResponse {
  if (reply.kind === 'too_long') return refused('The answer was too long.')
  if (reply.kind === 'error')
    return refused(
      reply.error instanceof ModelError && reply.error.code === 'model_unavailable'
        ? 'The provider doesn’t offer this app’s model. Choose another model.'
        : NO_ANSWER,
    )
  const problem = problemOf(reply.finish, reply.text.trim() !== '')
  if (problem === 'output_limit') return refused('The answer was too long.')
  if (problem !== null) return refused(NO_ANSWER)
  return { status: 'answered', text: redactKeys(reply.text).replaceAll(origin, '[redacted]') }
}

function stillAsks(sqlite: DatabaseSync, appId: string): boolean {
  try {
    return askingOf(sqlite, appId).asksModel
  } catch (error) {
    // Deleted meanwhile.
    if (error instanceof HttpError) return false
    throw error
  }
}
